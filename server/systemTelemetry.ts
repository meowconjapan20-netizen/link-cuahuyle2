import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import {
  HardwareEncoderType,
  SystemTelemetrySnapshot,
} from '../src/types/manga.ts';
import { detectHardwareCapabilities } from './hardwareDetector.ts';
import { jobTracker } from './jobTracker.ts';
import { getEffectiveAiConfig } from './settingsStore.ts';

const execFileAsync = promisify(execFile);

interface CpuTickSample {
  idle: number;
  total: number;
}

function readCpuTotals(): CpuTickSample {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.irq +
      cpu.times.idle;
  }
  return { idle, total };
}

let prevCpuSample: CpuTickSample = readCpuTotals();

export function sampleCpuUsagePercent(): number {
  const current = readCpuTotals();
  const deltaTotal = current.total - prevCpuSample.total;
  const deltaIdle = current.idle - prevCpuSample.idle;
  prevCpuSample = current;

  if (deltaTotal <= 0) {
    // Fallback to 1m load average normalized across cores if sampled within <1ms
    const load1m = os.loadavg()[0] || 0;
    const cores = Math.max(1, os.cpus().length);
    return Math.max(0, Math.min(100, Math.round((load1m / cores) * 100)));
  }

  const busy = Math.max(0, deltaTotal - deltaIdle);
  return Math.max(0, Math.min(100, Math.round((busy / deltaTotal) * 100)));
}

export interface LiveNvidiaStats {
  gpuAvailable: boolean;
  gpuName: string;
  gpuUtilizationPercent: number | null;
  vramUsedMb: number | null;
  vramTotalMb: number | null;
  gpuTempC: number | null;
}

export function parseNvidiaSmiCsv(csvLine: string): LiveNvidiaStats | null {
  const line = csvLine.trim().split(/\r?\n/)[0]?.trim();
  if (!line) return null;
  const parts = line.split(',').map((s) => s.trim());
  if (parts.length < 5) return null;

  const [name, utilStr, usedStr, totalStr, tempStr] = parts;
  const util = Number.parseFloat(utilStr);
  const used = Number.parseFloat(usedStr);
  const total = Number.parseFloat(totalStr);
  const temp = Number.parseFloat(tempStr);

  return {
    gpuAvailable: true,
    gpuName: name || 'NVIDIA GPU',
    gpuUtilizationPercent: Number.isFinite(util) ? Math.round(util) : null,
    vramUsedMb: Number.isFinite(used) ? Math.round(used) : null,
    vramTotalMb: Number.isFinite(total) ? Math.round(total) : null,
    gpuTempC: Number.isFinite(temp) ? Math.round(temp) : null,
  };
}

async function queryNvidiaSmiLive(): Promise<LiveNvidiaStats | null> {
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      [
        '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
        '--format=csv,noheader,nounits',
      ],
      { timeout: 1200 }
    );
    return parseNvidiaSmiCsv(stdout);
  } catch {
    return null;
  }
}

async function checkOllamaAlive(host: string): Promise<{ running: boolean; firstModel: string }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    const res = await fetch(`${host.replace(/\/+$/, '')}/api/tags`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { running: false, firstModel: '' };
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    const firstModel = data.models?.[0]?.name || '';
    return { running: true, firstModel };
  } catch {
    return { running: false, firstModel: '' };
  }
}

let cachedStaticHw: {
  checkedAt: number;
  detectedEncoder: HardwareEncoderType;
  ffmpegAvailable: boolean;
  gpuNameFallback: string;
  gpuAvailable: boolean;
} | null = null;

export async function collectRealSystemTelemetry(): Promise<SystemTelemetrySnapshot> {
  const now = Date.now();
  if (!cachedStaticHw || now - cachedStaticHw.checkedAt > 30000) {
    const hw = await detectHardwareCapabilities();
    cachedStaticHw = {
      checkedAt: now,
      detectedEncoder: hw.detectedEncoder,
      ffmpegAvailable: hw.ffmpegAvailable,
      gpuNameFallback: hw.gpuName,
      gpuAvailable: hw.gpuAvailable,
    };
  }

  const cpus = os.cpus();
  const cpuCores = Math.max(1, cpus.length);
  const cpuModel = cpus[0]?.model?.trim() || 'CPU';
  const cpuUsagePercent = sampleCpuUsagePercent();

  const totalMemBytes = os.totalmem();
  const freeMemBytes = os.freemem();
  const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
  const ramTotalGb = Math.round((totalMemBytes / (1024 ** 3)) * 10) / 10;
  const ramUsedGb = Math.round((usedMemBytes / (1024 ** 3)) * 10) / 10;

  const procMem = process.memoryUsage();
  const appRamMb = Math.round(procMem.rss / (1024 * 1024));
  const appHeapMb = Math.round(procMem.heapUsed / (1024 * 1024));

  const aiCfg = getEffectiveAiConfig();

  const [nvidiaStats, ollamaProbe] = await Promise.all([
    queryNvidiaSmiLive(),
    checkOllamaAlive(aiCfg.ollamaHost),
  ]);

  const activeJob = jobTracker.getSnapshot();

  return {
    timestamp: now,
    cpuUsagePercent,
    cpuCores,
    cpuModel,
    ramUsedGb,
    ramTotalGb,
    appRamMb,
    appHeapMb,
    gpuAvailable: nvidiaStats ? true : cachedStaticHw.gpuAvailable,
    gpuName: nvidiaStats?.gpuName || cachedStaticHw.gpuNameFallback,
    gpuUtilizationPercent: nvidiaStats?.gpuUtilizationPercent ?? null,
    vramUsedMb: nvidiaStats?.vramUsedMb ?? null,
    vramTotalMb: nvidiaStats?.vramTotalMb ?? null,
    gpuTempC: nvidiaStats?.gpuTempC ?? null,
    detectedEncoder: cachedStaticHw.detectedEncoder,
    ffmpegAvailable: cachedStaticHw.ffmpegAvailable,
    ollamaRunning: ollamaProbe.running,
    ollamaModel:
      aiCfg.ollamaModel !== 'auto'
        ? aiCfg.ollamaModel
        : ollamaProbe.firstModel || 'auto',
    aiProvider: aiCfg.aiProvider,
    localAiPowerMode: aiCfg.localAiPowerMode,
    activeJob,
  };
}
