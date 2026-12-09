import ffmpegStatic from 'ffmpeg-static';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import {
  HardwareEncoderType,
  PerformanceMode,
} from '../src/types/manga.ts';
import { buildHardwareFfmpegArgs } from '../src/utils/mangaPipeline.ts';

const execFileAsync = promisify(execFile);

export interface DetectedHardwareInfo {
  ffmpegAvailable: boolean;
  ffmpegPath: string;
  ffmpegSource: 'embedded_static' | 'system_path' | 'unavailable';
  detectedEncoder: HardwareEncoderType;
  availableEncoders: HardwareEncoderType[];
  gpuAvailable: boolean;
  gpuName: string;
  vramMb?: number;
  recommendedArgs: string;
}

export function resolveEmbeddedFfmpegPath(): string | null {
  if (!ffmpegStatic || typeof ffmpegStatic !== 'string') return null;
  const unpacked = ffmpegStatic.includes('app.asar')
    ? ffmpegStatic.replace('app.asar', 'app.asar.unpacked')
    : ffmpegStatic;

  if (fs.existsSync(unpacked)) return unpacked;
  if (fs.existsSync(ffmpegStatic)) return ffmpegStatic;
  return null;
}

async function probeFfmpegEncoders(
  binaryPath: string
): Promise<HardwareEncoderType[] | null> {
  try {
    const { stdout } = await execFileAsync(
      binaryPath,
      ['-hide_banner', '-encoders'],
      { timeout: 3000 }
    );
    const available: HardwareEncoderType[] = [];
    if (stdout.includes('h264_nvenc')) available.push(HardwareEncoderType.NVENC);
    if (stdout.includes('h264_amf')) available.push(HardwareEncoderType.AMF);
    if (stdout.includes('h264_qsv')) available.push(HardwareEncoderType.QSV);
    if (stdout.includes('libx264')) available.push(HardwareEncoderType.CPU_X264);
    if (available.length === 0) {
      available.push(HardwareEncoderType.CPU_X264);
    }
    return available;
  } catch {
    return null;
  }
}

export interface GpuDetectionResult {
  gpuAvailable: boolean;
  vendor: 'nvidia' | 'amd' | 'intel' | 'cpu';
  gpuName: string;
  vramMb?: number;
}

export async function detectPhysicalGpu(): Promise<GpuDetectionResult> {
  // 1. Real nvidia-smi check (Windows & Linux)
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 1800 }
    );
    const firstLine = stdout.trim().split('\n')[0];
    if (firstLine) {
      const [name, mem] = firstLine.split(',').map((s) => s.trim());
      const vramMb = Number.parseInt(mem || '', 10);
      return {
        gpuAvailable: true,
        vendor: 'nvidia',
        gpuName: name || 'NVIDIA GeForce GPU',
        vramMb: Number.isFinite(vramMb) ? vramMb : undefined,
      };
    }
  } catch {
    // nvidia-smi not available
  }

  // 2. Windows WMI VideoController check for AMD Radeon / Intel Arc / Iris Xe
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          'Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name',
        ],
        { timeout: 2500 }
      );
      const names = stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const joined = names.join(' / ');
      const lower = joined.toLowerCase();
      if (lower.includes('nvidia')) {
        return { gpuAvailable: true, vendor: 'nvidia', gpuName: joined };
      }
      if (lower.includes('amd') || lower.includes('radeon')) {
        return { gpuAvailable: true, vendor: 'amd', gpuName: joined };
      }
      if (lower.includes('intel')) {
        return { gpuAvailable: true, vendor: 'intel', gpuName: joined };
      }
      if (joined) {
        return { gpuAvailable: false, vendor: 'cpu', gpuName: joined };
      }
    } catch {
      // ignore
    }
  }

  const cpus = os.cpus();
  const rawModel = cpus[0]?.model?.trim() || '';
  const cpuModel = rawModel && rawModel.toLowerCase() !== 'unknown' ? rawModel : 'CPU đa nhân';
  return {
    gpuAvailable: false,
    vendor: 'cpu',
    gpuName: `${cpuModel} (${cpus.length} nhân · Không có GPU rời)`,
  };
}

function pickUsableEncoder(
  ffmpegSupports: HardwareEncoderType[],
  physicalGpu: GpuDetectionResult
): HardwareEncoderType {
  if (
    physicalGpu.vendor === 'nvidia' &&
    ffmpegSupports.includes(HardwareEncoderType.NVENC)
  ) {
    return HardwareEncoderType.NVENC;
  }
  if (
    physicalGpu.vendor === 'amd' &&
    ffmpegSupports.includes(HardwareEncoderType.AMF)
  ) {
    return HardwareEncoderType.AMF;
  }
  if (
    physicalGpu.vendor === 'intel' &&
    ffmpegSupports.includes(HardwareEncoderType.QSV)
  ) {
    return HardwareEncoderType.QSV;
  }
  return HardwareEncoderType.CPU_X264;
}

export async function detectHardwareCapabilities(
  mode: PerformanceMode = PerformanceMode.AUTO
): Promise<DetectedHardwareInfo> {
  const gpuInfo = await detectPhysicalGpu();
  const embeddedPath = resolveEmbeddedFfmpegPath();

  const embeddedEncoders = embeddedPath
    ? await probeFfmpegEncoders(embeddedPath)
    : null;
  const systemEncoders = await probeFfmpegEncoders('ffmpeg');

  let chosenBinary = '';
  let ffmpegSource: DetectedHardwareInfo['ffmpegSource'] = 'unavailable';
  let compiledEncoders: HardwareEncoderType[] = [HardwareEncoderType.CPU_X264];

  if (embeddedPath && embeddedEncoders) {
    chosenBinary = embeddedPath;
    ffmpegSource = 'embedded_static';
    compiledEncoders = embeddedEncoders;

    const embBest = pickUsableEncoder(embeddedEncoders, gpuInfo);
    const sysBest = systemEncoders ? pickUsableEncoder(systemEncoders, gpuInfo) : null;
    if (
      embBest === HardwareEncoderType.CPU_X264 &&
      sysBest &&
      sysBest !== HardwareEncoderType.CPU_X264 &&
      systemEncoders
    ) {
      chosenBinary = 'ffmpeg';
      ffmpegSource = 'system_path';
      compiledEncoders = systemEncoders;
    }
  } else if (systemEncoders) {
    chosenBinary = 'ffmpeg';
    ffmpegSource = 'system_path';
    compiledEncoders = systemEncoders;
  }

  const detectedEncoder = pickUsableEncoder(compiledEncoders, gpuInfo);
  const ffmpegAvailable = ffmpegSource !== 'unavailable';

  // Expose only genuinely usable encoders on this machine
  const availableEncoders: HardwareEncoderType[] = [HardwareEncoderType.CPU_X264];
  if (detectedEncoder !== HardwareEncoderType.CPU_X264) {
    availableEncoders.unshift(detectedEncoder);
  }

  return {
    ffmpegAvailable,
    ffmpegPath: chosenBinary,
    ffmpegSource,
    detectedEncoder,
    availableEncoders,
    gpuAvailable: gpuInfo.gpuAvailable,
    gpuName: gpuInfo.gpuName,
    vramMb: gpuInfo.vramMb,
    recommendedArgs: buildHardwareFfmpegArgs(detectedEncoder, mode).join(' '),
  };
}
