import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  ChapterInput,
  CharacterProfile,
  DraftCheckpointSummary,
  FrameLayoutMode,
  LocalAiBootstrapState,
  LocalAiStatusSnapshot,
  MangaImage,
  OcrPageResult,
  SceneMood,
  TslDocument,
  VideoAspectRatio,
} from '../src/types/manga.ts';
import {
  buildCleanScriptText,
  buildTslDocument,
  groupImagesForTslScenes,
  normalizeAspectRatio,
  normalizeLayoutMode,
  sanitizeCleanScriptSegment,
} from '../src/utils/tslPipeline.ts';
import { loadApprovedImageBuffer } from './geminiService.ts';
import { detectPhysicalGpu } from './hardwareDetector.ts';
import { optimizeImageBufferForOllamaVision } from './imageOptimizer.ts';
import { jobTracker } from './jobTracker.ts';
import { createLocalOcrSession } from './localOcrService.ts';
import {
  buildDraftSignature,
  buildOllamaHardwareProfile,
  compactCharacterBible,
  compactRollingSummary,
} from './ollamaPower.ts';
import {
  applyPortableRuntimeEnvironment,
  getPortableEnvSnapshot,
} from './portableRuntime.ts';
import { resolveProjectDiskDir } from './projectPaths.ts';
import {
  getEffectiveAiConfig,
  getEffectiveGeminiApiKey,
  getSettingsDir,
} from './settingsStore.ts';

const execFileAsync = promisify(execFile);
const activeOllamaChildPids = new Set<number>();
let lastUsedOllamaModel = '';

const OFFICIAL_OLLAMA_WINDOWS_ZIP_URL =
  'https://ollama.com/download/ollama-windows-amd64.zip';

const bootstrapState: LocalAiBootstrapState = {
  inProgress: false,
  stage: 'idle',
  message: 'Chưa khởi chạy cài đặt tự động.',
  downloadedMb: 0,
  totalMb: 0,
  percent: 0,
  targetModel: 'qwen2.5vl:7b',
};

export function getBootstrapState(): LocalAiBootstrapState {
  return { ...bootstrapState };
}

export function selectRecommendedOllamaModel(
  vramMb?: number,
  totalRamGb?: number
): string {
  const ramGb =
    totalRamGb ?? Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
  if (typeof vramMb === 'number' && vramMb >= 6000) {
    return 'qwen2.5vl:7b';
  }
  if (typeof vramMb === 'number' && vramMb >= 3600) {
    return 'gemma3:4b';
  }
  if (ramGb >= 14) {
    return 'qwen2.5:7b';
  }
  return 'gemma3:4b';
}

export function pickActiveOllamaModel(
  installedModels: string[],
  preferredSetting: string,
  recommendedModel: string
): string {
  const cleanPref = (preferredSetting || '').trim();
  if (cleanPref && cleanPref !== 'auto') {
    const exact = installedModels.find(
      (m) => m === cleanPref || m.startsWith(`${cleanPref}:`)
    );
    return exact || cleanPref;
  }

  const priority = [
    'qwen2.5vl:7b',
    'qwen2.5vl',
    'gemma3:4b',
    'qwen2.5:7b',
    'qwen2.5:3b',
  ];
  for (const candidate of priority) {
    const match = installedModels.find(
      (m) => m === candidate || m.startsWith(candidate)
    );
    if (match) return match;
  }

  return installedModels[0] || recommendedModel;
}

export function isVisionCapableModel(modelName: string): boolean {
  const lower = (modelName || '').toLowerCase();
  return (
    lower.includes('vl') ||
    lower.includes('vision') ||
    lower.includes('llava') ||
    lower.includes('minicpm-v') ||
    lower.includes('gemma3') ||
    lower.includes('moondream') ||
    lower.includes('bakllava')
  );
}

export function extractJsonFromOllamaResponse<T = Record<string, unknown>>(
  rawText: string
): T {
  const stripped = (rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  try {
    return JSON.parse(stripped) as T;
  } catch {
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(stripped.slice(start, end + 1)) as T;
    }
    throw new Error('Ollama không trả về JSON hợp lệ.');
  }
}

export async function probeOllamaServer(host: string): Promise<{
  running: boolean;
  models: string[];
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${host.replace(/\/+$/, '')}/api/tags`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { running: false, models: [] };
    const data = (await res.json()) as {
      models?: Array<{ name?: string }>;
    };
    const models = (data.models || [])
      .map((m) => (m.name || '').trim())
      .filter(Boolean);
    return { running: true, models };
  } catch {
    return { running: false, models: [] };
  }
}

async function resolveOllamaExecutable(portableExePath: string): Promise<{
  installed: boolean;
  exePath: string;
}> {
  if (fs.existsSync(portableExePath)) {
    return { installed: true, exePath: portableExePath };
  }
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const { stdout } = await execFileAsync(cmd, ['ollama'], { timeout: 1500 });
    const found = stdout.split(/\r?\n/)[0]?.trim();
    if (found && fs.existsSync(found)) {
      return { installed: true, exePath: found };
    }
  } catch {
    // not installed on PATH
  }
  return { installed: false, exePath: portableExePath };
}

export function hasInstalledOllamaModelOnDisk(ollamaModelsDir: string): boolean {
  const manifestsDir = path.join(ollamaModelsDir, 'manifests');
  if (!fs.existsSync(manifestsDir)) return false;

  const walk = (dir: string, depth: number): boolean => {
    if (depth > 5) return false;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const ent of entries) {
      if (ent.isFile()) return true;
      if (ent.isDirectory() && walk(path.join(dir, ent.name), depth + 1)) {
        return true;
      }
    }
    return false;
  };

  return walk(manifestsDir, 0);
}

export function evaluatePortableResourcesReadiness(params: {
  ollamaInstalled: boolean;
  installedModels: string[];
  ollamaModelsDir: string;
}): {
  hasModelOnDisk: boolean;
  resourcesReady: boolean;
  missingResourcesReason: string;
} {
  const diskModel = hasInstalledOllamaModelOnDisk(params.ollamaModelsDir);
  const hasModel = params.installedModels.length > 0 || diskModel;
  const missing: string[] = [];
  if (!params.ollamaInstalled) missing.push('Ollama');
  if (!hasModel) missing.push('Model AI');

  return {
    hasModelOnDisk: diskModel,
    resourcesReady: params.ollamaInstalled && hasModel,
    missingResourcesReason:
      missing.length > 0 ? `Thiếu ${missing.join(' & ')} trong ./runtime/` : '',
  };
}

export async function getLocalAiStatusSnapshot(
  appRoot: string
): Promise<LocalAiStatusSnapshot> {
  const portablePaths = applyPortableRuntimeEnvironment(appRoot, {
    ensureDirs: true,
    overwriteExisting: false,
  });
  const aiCfg = getEffectiveAiConfig();
  const [exeInfo, probe, gpuInfo] = await Promise.all([
    resolveOllamaExecutable(portablePaths.ollamaExePath),
    probeOllamaServer(aiCfg.ollamaHost),
    detectPhysicalGpu(),
  ]);

  const recommendedModel = selectRecommendedOllamaModel(gpuInfo.vramMb);
  const selectedModel = pickActiveOllamaModel(
    probe.models,
    aiCfg.ollamaModel,
    recommendedModel
  );
  const readiness = evaluatePortableResourcesReadiness({
    ollamaInstalled: exeInfo.installed,
    installedModels: probe.models,
    ollamaModelsDir: portablePaths.ollamaModelsDir,
  });

  return {
    platform: process.platform,
    appRoot: portablePaths.appRoot,
    runtimeDir: portablePaths.runtimeDir,
    ollamaExePath: exeInfo.exePath,
    ollamaInstalled: exeInfo.installed,
    ollamaHost: aiCfg.ollamaHost,
    ollamaRunning: probe.running,
    installedModels: probe.models,
    hasModelOnDisk: readiness.hasModelOnDisk,
    resourcesReady: readiness.resourcesReady,
    missingResourcesReason: readiness.missingResourcesReason,
    recommendedModel,
    selectedModel,
    aiProvider: aiCfg.aiProvider,
    localAiPowerMode: aiCfg.localAiPowerMode,
    hasGeminiApiKey: Boolean(getEffectiveGeminiApiKey()),
    portableEnv: getPortableEnvSnapshot(portablePaths),
    bootstrap: getBootstrapState(),
  };
}

async function downloadFileWithProgress(
  url: string,
  destPath: string,
  signal: AbortSignal,
  onProgress: (downloadedMb: number, totalMb: number, percent: number) => void
): Promise<void> {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) {
    throw new Error(`Không tải được gói Ollama (HTTP ${res.status})`);
  }
  const contentLength = Number(res.headers.get('content-length') || '0');
  const totalMb = contentLength > 0 ? Math.round((contentLength / 1048576) * 10) / 10 : 0;

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const fileStream = fs.createWriteStream(destPath);
  const reader = res.body.getReader();
  let downloadedBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (signal.aborted) throw new Error('Đã hủy tải Ollama.');
      if (value) {
        fileStream.write(Buffer.from(value));
        downloadedBytes += value.byteLength;
        const dlMb = Math.round((downloadedBytes / 1048576) * 10) / 10;
        const pct =
          contentLength > 0
            ? Math.min(99, Math.round((downloadedBytes / contentLength) * 100))
            : 15;
        onProgress(dlMb, totalMb, pct);
      }
    }
  } finally {
    fileStream.end();
  }
}

async function startOllamaBackgroundServer(
  exePath: string,
  portablePaths: ReturnType<typeof applyPortableRuntimeEnvironment>
): Promise<void> {
  const logFile = path.join(portablePaths.tempDir, 'ollama-serve.log');
  const out = fs.openSync(logFile, 'a');
  const child = spawn(exePath, ['serve'], {
    cwd: portablePaths.ollamaDir,
    env: {
      ...process.env,
      OLLAMA_MODELS: portablePaths.ollamaModelsDir,
      OLLAMA_HOST: '127.0.0.1:11434',
      OLLAMA_KEEP_ALIVE: process.env.OLLAMA_KEEP_ALIVE || '30s',
      TEMP: portablePaths.tempDir,
      TMP: portablePaths.tempDir,
      TMPDIR: portablePaths.tempDir,
    },
    detached: true,
    stdio: ['ignore', out, out],
    windowsHide: true,
  });
  if (typeof child.pid === 'number' && child.pid > 0) {
    activeOllamaChildPids.add(child.pid);
  }
  child.unref();
}

async function probeRunningOllamaModels(host: string): Promise<string[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    const res = await fetch(`${host.replace(/\/+$/, '')}/api/ps`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{ name?: string; model?: string }>;
    };
    return (data.models || [])
      .map((m) => (m.name || m.model || '').trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function unloadOllamaModelFromVram(
  host: string,
  model: string
): Promise<boolean> {
  if (!model || model === 'auto') return false;
  const base = host.replace(/\/+$/, '');
  const tryEndpoint = async (endpoint: string, payload: unknown) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    try {
      const res = await fetch(`${base}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);
      return res.ok;
    } catch {
      clearTimeout(timer);
      return false;
    }
  };

  const okGen = await tryEndpoint('/api/generate', {
    model,
    prompt: '',
    stream: false,
    keep_alive: 0,
  });
  if (okGen) return true;

  return tryEndpoint('/api/chat', {
    model,
    messages: [],
    stream: false,
    keep_alive: 0,
  });
}

/**
 * Cancels any running AI job, sends `keep_alive: 0` to Ollama to immediately release VRAM,
 * and kills Ollama / FFmpeg child processes so RAM/VRAM/CPU return to 0% immediately.
 */
export async function releaseOllamaVramAndProcesses(options?: {
  reason?: string;
}): Promise<{
  ok: boolean;
  unloadedModels: string[];
  killedProcesses: string[];
  message: string;
}> {
  const reason =
    options?.reason || 'Người dùng đã yêu cầu Dừng & Xả VRAM ngay lập tức.';
  jobTracker.cancel(reason);

  const aiCfg = getEffectiveAiConfig();
  const baseHost = aiCfg.ollamaHost;

  const [psModels, tagProbe] = await Promise.all([
    probeRunningOllamaModels(baseHost),
    probeOllamaServer(baseHost),
  ]);

  const candidates = new Set<string>(psModels);
  if (lastUsedOllamaModel) candidates.add(lastUsedOllamaModel);
  if (aiCfg.ollamaModel && aiCfg.ollamaModel !== 'auto') {
    candidates.add(aiCfg.ollamaModel);
  }
  for (const m of tagProbe.models.slice(0, 3)) {
    candidates.add(m);
  }

  const unloadedModels: string[] = [];
  await Promise.all(
    Array.from(candidates).map(async (model) => {
      const ok = await unloadOllamaModelFromVram(baseHost, model);
      if (ok) unloadedModels.push(model);
    })
  );

  const killedProcesses: string[] = [];

  for (const pid of Array.from(activeOllamaChildPids)) {
    try {
      process.kill(pid, 'SIGTERM');
      killedProcesses.push(`pid:${pid}`);
    } catch {
      // process may already have exited
    }
    activeOllamaChildPids.delete(pid);
  }

  if (process.platform === 'win32') {
    for (const imgName of [
      'ollama.exe',
      'ollama_llama_server.exe',
      'ffmpeg.exe',
    ]) {
      try {
        await execFileAsync('taskkill', ['/F', '/IM', imgName, '/T'], {
          timeout: 2500,
        });
        killedProcesses.push(imgName);
      } catch {
        // process not running
      }
    }
  }

  return {
    ok: true,
    unloadedModels,
    killedProcesses,
    message:
      unloadedModels.length > 0 || killedProcesses.length > 0
        ? `Đã xả sạch VRAM (${unloadedModels.join(', ') || 'Ollama'}) và dừng tiến trình con.`
        : 'Đã hủy tác vụ & gửi lệnh xả sạch VRAM/CPU về 0%.',
  };
}

/**
 * Best-effort synchronous cleanup invoked during Node process shutdown (`SIGINT`/`SIGTERM`/`exit`).
 */
export function releaseOllamaProcessesOnExitSync(): void {
  for (const pid of Array.from(activeOllamaChildPids)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ignore
    }
    activeOllamaChildPids.delete(pid);
  }

  if (process.platform === 'win32') {
    for (const imgName of [
      'ollama.exe',
      'ollama_llama_server.exe',
      'ffmpeg.exe',
    ]) {
      try {
        execFileSync('taskkill', ['/F', '/IM', imgName, '/T'], {
          stdio: 'ignore',
          timeout: 1500,
        });
      } catch {
        // ignore
      }
    }
  }
}

async function pullOllamaModelWithProgress(
  host: string,
  modelName: string,
  signal: AbortSignal,
  onProgress: (downloadedMb: number, totalMb: number, percent: number, statusText: string) => void
): Promise<void> {
  const res = await fetch(`${host.replace(/\/+$/, '')}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: modelName, stream: true }),
    signal,
  });

  if (!res.ok || !res.body) {
    throw new Error(`Không thể kéo model ${modelName} (HTTP ${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed) as {
          status?: string;
          completed?: number;
          total?: number;
          error?: string;
        };
        if (msg.error) throw new Error(msg.error);
        const totalBytes = msg.total || 0;
        const completedBytes = msg.completed || 0;
        const dlMb = Math.round((completedBytes / 1048576) * 10) / 10;
        const totMb = Math.round((totalBytes / 1048576) * 10) / 10;
        const pct =
          totalBytes > 0 ? Math.min(100, Math.round((completedBytes / totalBytes) * 100)) : 10;
        onProgress(dlMb, totMb, pct, msg.status || 'Đang tải model...');
      } catch (e) {
        if (e instanceof Error && !e.message.includes('JSON')) throw e;
      }
    }
  }
}

export function startPortableOllamaBootstrap(
  appRoot: string,
  requestedModel?: string
): LocalAiBootstrapState {
  if (bootstrapState.inProgress) {
    return getBootstrapState();
  }

  const signal = jobTracker.startJob({
    stepIndex: 1,
    totalSteps: 3,
    stepLabel: 'Đang kiểm tra môi trường Ollama Portable...',
    totalItems: 100,
  });

  bootstrapState.inProgress = true;
  bootstrapState.stage = 'checking';
  bootstrapState.downloadedMb = 0;
  bootstrapState.totalMb = 0;
  bootstrapState.percent = 2;
  bootstrapState.error = undefined;
  bootstrapState.message = 'Đang kiểm tra Ollama & dung lượng ổ đĩa chứa app...';

  (async () => {
    try {
      const portablePaths = applyPortableRuntimeEnvironment(appRoot, {
        ensureDirs: true,
        overwriteExisting: true,
      });
      const aiCfg = getEffectiveAiConfig();
      const gpu = await detectPhysicalGpu();
      const targetModel =
        requestedModel && requestedModel !== 'auto'
          ? requestedModel
          : aiCfg.ollamaModel !== 'auto'
            ? aiCfg.ollamaModel
            : selectRecommendedOllamaModel(gpu.vramMb);
      bootstrapState.targetModel = targetModel;

      let exeInfo = await resolveOllamaExecutable(portablePaths.ollamaExePath);

      // 1. Download & extract portable Ollama on Windows if missing
      if (!exeInfo.installed) {
        if (process.platform !== 'win32') {
          throw new Error(
            'Tự tải ollama-windows-amd64.zip chỉ chạy trên Windows. Trên Linux/Mac hãy cài Ollama bản cục bộ hoặc trỏ Ollama Host trong Cài đặt.'
          );
        }

        const zipPath = path.join(
          portablePaths.tempDir,
          'ollama-windows-amd64.zip'
        );
        bootstrapState.stage = 'downloading_ollama';
        bootstrapState.message = `Đang tải ollama-windows-amd64.zip vào ${portablePaths.tempDir}...`;

        await downloadFileWithProgress(
          OFFICIAL_OLLAMA_WINDOWS_ZIP_URL,
          zipPath,
          signal,
          (dlMb, totMb, pct) => {
            bootstrapState.downloadedMb = dlMb;
            bootstrapState.totalMb = totMb;
            bootstrapState.percent = Math.round(pct * 0.4);
            bootstrapState.message = `Đang tải Ollama: ${dlMb} MB${totMb ? ` / ${totMb} MB` : ''} (${pct}%)`;
            jobTracker.updateProgress({
              stepIndex: 1,
              totalSteps: 3,
              stepLabel: bootstrapState.message,
              currentItem: pct,
              totalItems: 100,
              percent: bootstrapState.percent,
            });
          }
        );

        bootstrapState.stage = 'extracting_ollama';
        bootstrapState.percent = 45;
        bootstrapState.message = `Đang giải nén vào ${portablePaths.ollamaDir}...`;
        jobTracker.updateProgress({
          stepIndex: 2,
          totalSteps: 3,
          stepLabel: bootstrapState.message,
          percent: 45,
        });

        await execFileAsync(
          'powershell',
          [
            '-NoProfile',
            '-Command',
            `Expand-Archive -Path "${zipPath}" -DestinationPath "${portablePaths.ollamaDir}" -Force`,
          ],
          { timeout: 120000 }
        );
        fs.rmSync(zipPath, { force: true });
        exeInfo = await resolveOllamaExecutable(portablePaths.ollamaExePath);
        if (!exeInfo.installed) {
          throw new Error('Giải nén xong nhưng không thấy ollama.exe.');
        }
      }

      // 2. Start `ollama serve` pointing strictly to portable ./runtime/models
      let probe = await probeOllamaServer(aiCfg.ollamaHost);
      if (!probe.running) {
        bootstrapState.stage = 'starting_server';
        bootstrapState.percent = 50;
        bootstrapState.message = 'Đang khởi chạy máy chủ Ollama cục bộ (127.0.0.1:11434)...';
        jobTracker.updateProgress({
          stepIndex: 2,
          totalSteps: 3,
          stepLabel: bootstrapState.message,
          percent: 50,
        });

        await startOllamaBackgroundServer(exeInfo.exePath, portablePaths);

        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 500));
          probe = await probeOllamaServer(aiCfg.ollamaHost);
          if (probe.running) break;
        }
        if (!probe.running) {
          throw new Error('Không thể khởi động tiến trình Ollama cục bộ.');
        }
      }

      // 3. Pull model into ./runtime/models if not yet installed
      const alreadyHas = probe.models.some(
        (m) => m === targetModel || m.startsWith(`${targetModel}:`)
      );
      if (!alreadyHas) {
        bootstrapState.stage = 'pulling_model';
        bootstrapState.message = `Đang tải model ${targetModel} vào ${portablePaths.ollamaModelsDir}...`;
        await pullOllamaModelWithProgress(
          aiCfg.ollamaHost,
          targetModel,
          signal,
          (dlMb, totMb, pct, statusLine) => {
            bootstrapState.downloadedMb = dlMb;
            bootstrapState.totalMb = totMb;
            bootstrapState.percent = 50 + Math.round(pct * 0.5);
            bootstrapState.message = `[Model ${targetModel}] ${statusLine}: ${dlMb}${totMb ? ` / ${totMb}` : ''} MB (${pct}%)`;
            jobTracker.updateProgress({
              stepIndex: 3,
              totalSteps: 3,
              stepLabel: bootstrapState.message,
              currentItem: pct,
              totalItems: 100,
              percent: bootstrapState.percent,
            });
          }
        );
      }

      bootstrapState.stage = 'ready';
      bootstrapState.percent = 100;
      bootstrapState.inProgress = false;
      bootstrapState.message = `Sẵn sàng! Ollama và model ${targetModel} đã nằm gọn trong thư mục app.`;
      jobTracker.complete(bootstrapState.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi cài đặt Ollama cục bộ.';
      bootstrapState.stage = 'error';
      bootstrapState.inProgress = false;
      bootstrapState.error = msg;
      bootstrapState.message = msg;
      jobTracker.fail(msg);
    }
  })();

  return getBootstrapState();
}

async function callOllamaChatJson<T>(params: {
  host: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  imagesBase64?: string[];
  signal?: AbortSignal;
  hardwareOptions: ReturnType<typeof buildOllamaHardwareProfile>['ollamaOptions'];
  keepAlive?: string | number;
}): Promise<T> {
  const {
    host,
    model,
    systemPrompt,
    userPrompt,
    imagesBase64,
    signal,
    hardwareOptions,
    keepAlive = '30s',
  } = params;
  const message: {
    role: 'user';
    content: string;
    images?: string[];
  } = {
    role: 'user',
    content: userPrompt,
  };
  if (imagesBase64 && imagesBase64.length > 0) {
    message.images = imagesBase64;
  }

  lastUsedOllamaModel = model;

  const res = await fetch(`${host.replace(/\/+$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model,
      stream: false,
      format: 'json',
      keep_alive: keepAlive,
      options: {
        num_ctx: hardwareOptions.num_ctx,
        num_predict: hardwareOptions.num_predict,
        num_gpu: hardwareOptions.num_gpu,
        num_thread: hardwareOptions.num_thread,
        temperature: hardwareOptions.temperature,
      },
      messages: [
        { role: 'system', content: systemPrompt },
        message,
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `Ollama phản hồi lỗi HTTP ${res.status}: ${errText.slice(0, 240)}`
    );
  }

  const payload = (await res.json()) as {
    message?: { content?: string };
    response?: string;
  };
  const content = payload.message?.content ?? payload.response ?? '';
  return extractJsonFromOllamaResponse<T>(content);
}

interface StoredRecapDraft {
  signature: string;
  projectSlug: string;
  completedClusters: number;
  totalClusters: number;
  completedImages: number;
  totalImages: number;
  rollingSummary: string;
  settingText: string;
  climaxText: string;
  characters: CharacterProfile[];
  tslRawScenes: Array<{
    chapter_index: number;
    text_segment: string;
    image_ids: string[];
    sub_beats: Array<{ image_id: string; cue_text: string; weight: number }>;
    layout_mode: FrameLayoutMode;
    mood: SceneMood;
  }>;
  ocrResults: OcrPageResult[];
  previousNarration: string;
  updatedAt: string;
}

export function resolveRecapDraftFilePath(
  projectSlug?: string,
  rootPath?: string
): string {
  const safeSlug = (projectSlug || 'default-recap').replace(/[^a-zA-Z0-9_-]/g, '-');
  if (projectSlug) {
    const projectDir = resolveProjectDiskDir(projectSlug, rootPath);
    const outputDir = path.join(projectDir, 'output');
    fs.mkdirSync(outputDir, { recursive: true });
    return path.join(outputDir, 'recap-draft.json');
  }
  const draftsDir = path.join(getSettingsDir(), 'drafts');
  fs.mkdirSync(draftsDir, { recursive: true });
  return path.join(draftsDir, `${safeSlug}.recap-draft.json`);
}

function readStoredDraft(filePath: string): StoredRecapDraft | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as StoredRecapDraft;
    if (!parsed || !Array.isArray(parsed.tslRawScenes)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredDraft(filePath: string, draft: StoredRecapDraft): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(draft, null, 2), 'utf-8');
  fs.renameSync(tmpFile, filePath);
}

export function clearRecapDraftCheckpoint(
  projectSlug?: string,
  rootPath?: string
): boolean {
  const filePath = resolveRecapDraftFilePath(projectSlug, rootPath);
  if (fs.existsSync(filePath)) {
    fs.rmSync(filePath, { force: true });
    return true;
  }
  return false;
}

export function getDraftSummaryForProject(
  projectSlug?: string,
  rootPath?: string
): DraftCheckpointSummary {
  const safeSlug = projectSlug || 'default-recap';
  const filePath = resolveRecapDraftFilePath(projectSlug, rootPath);
  const draft = readStoredDraft(filePath);
  if (!draft || draft.completedClusters <= 0) {
    return {
      hasDraft: false,
      projectSlug: safeSlug,
      completedClusters: 0,
      totalClusters: 0,
      completedImages: 0,
      totalImages: 0,
      updatedAt: '',
    };
  }
  return {
    hasDraft: true,
    projectSlug: draft.projectSlug || safeSlug,
    completedClusters: draft.completedClusters,
    totalClusters: draft.totalClusters,
    completedImages: draft.completedImages,
    totalImages: draft.totalImages,
    updatedAt: draft.updatedAt,
  };
}

async function interruptibleThermalRest(
  ms: number,
  signal: AbortSignal
): Promise<void> {
  if (ms <= 0) return;
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    await jobTracker.waitIfPausedOrAborted(signal);
    const slice = Math.min(200, Math.max(0, deadline - Date.now()));
    if (slice <= 0) break;
    await new Promise((r) => setTimeout(r, slice));
  }
}

function buildFallbackBeatsForCluster(
  group: MangaImage[],
  ocrMap: Map<string, OcrPageResult>
): Array<{ image_id: string; cue_text: string; weight: number }> {
  return group.map((img, idx) => {
    const ocr = ocrMap.get(img.id);
    const cleanOcr = (ocr?.text || '').slice(0, 120).trim();
    const rawFallback = cleanOcr
      ? `Khung tranh trang ${img.pageIndex + 1} chương ${img.chapterNumber} vang lên lời thoại "${cleanOcr}".`
      : `Sang tới khung hình trang ${img.pageIndex + 1} chương ${img.chapterNumber}, mạch truyện tiếp tục dâng cao đầy cuốn hút.`;
    const cue = sanitizeCleanScriptSegment(rawFallback);
    return {
      image_id: img.id,
      cue_text: cue,
      weight: Math.max(8, cue.length + (idx === 0 ? 4 : 0)),
    };
  });
}

/**
 * Pipeline Local AI Vô Hạn Lần (100+ chương không giới hạn token):
 * - Chia toàn bộ ảnh đã duyệt thành từng cụm ĐÚNG 4–5 ảnh/lượt (khớp 1 cảnh .TSL).
 * - Nén & thu nhỏ ảnh <= 768px (JPEG ~78%) trước khi base64 (~250 tokens/ảnh, tổng < 3500 tokens << 8192).
 * - Truyền num_ctx: 8192, num_predict: 1024, num_gpu/num_thread theo Mức 1/2/3 & keep_alive: '30s'.
 * - Trí nhớ cuốn chiếu (Rolling Memory) giới hạn kích thước O(1) + Tự động lưu nháp sau mỗi cụm.
 */
export async function analyzeMangaRecapWithOllama(params: {
  projectName: string;
  chapters: ChapterInput[];
  approvedImages: MangaImage[];
  styleHint?: string;
  aspectRatio?: VideoAspectRatio;
  defaultFrameMode?: FrameLayoutMode;
  preferredGroupSize?: 4 | 5;
  externalVoiceDurationMs?: number | null;
  speed?: number;
  projectRoot: string;
  projectSlug?: string;
  rootPath?: string;
  resumeFromDraft?: boolean;
}): Promise<{
  tslDocument: TslDocument;
  cleanScriptText: string;
  storySummary: string;
  setting: string;
  climax: string;
  characters: CharacterProfile[];
  ocrResults: OcrPageResult[];
  modelUsed: string;
  resumedFromCluster: number;
}> {
  const {
    projectName,
    approvedImages,
    styleHint,
    aspectRatio = '16:9',
    defaultFrameMode = 'spotlight_grid',
    preferredGroupSize = 4,
    externalVoiceDurationMs = null,
    speed = 1.0,
    projectRoot,
    projectSlug,
    rootPath,
    resumeFromDraft = true,
  } = params;

  const portablePaths = applyPortableRuntimeEnvironment(projectRoot, {
    ensureDirs: true,
    overwriteExisting: false,
  });
  const initialCfg = getEffectiveAiConfig();
  const projectDir = projectSlug
    ? resolveProjectDiskDir(projectSlug, rootPath)
    : undefined;
  const draftPath = resolveRecapDraftFilePath(projectSlug, rootPath);

  const signal = jobTracker.startJob({
    stepIndex: 1,
    totalSteps: 3,
    stepLabel: `[Bước 1/3] Kiểm tra Ollama & chuẩn bị cụm 4–5 ảnh cho ${approvedImages.length} trang...`,
    totalItems: approvedImages.length,
  });

  let ocrSession: Awaited<ReturnType<typeof createLocalOcrSession>> | null = null;

  try {
    const [probe, gpuInfo] = await Promise.all([
      probeOllamaServer(initialCfg.ollamaHost),
      detectPhysicalGpu(),
    ]);
    if (!probe.running) {
      throw new Error(
        `Chưa kết nối được Ollama tại ${initialCfg.ollamaHost}. Hãy bấm "Tải & Khởi chạy Ollama Portable" ngay trên màn hình hoặc chạy setup.bat.`
      );
    }

    const recommended = selectRecommendedOllamaModel(gpuInfo.vramMb);
    const activeModel = pickActiveOllamaModel(
      probe.models,
      initialCfg.ollamaModel,
      recommended
    );
    if (probe.models.length === 0) {
      throw new Error(
        `Ollama đã bật nhưng chưa có model nào trong ${portablePaths.ollamaModelsDir}. Hãy tải model ${activeModel} trước.`
      );
    }

    const useVision = isVisionCapableModel(activeModel);
    const groups = groupImagesForTslScenes(approvedImages, preferredGroupSize);
    const signature = buildDraftSignature(
      projectName,
      approvedImages,
      preferredGroupSize
    );

    let rollingSummary = '';
    let settingText = '';
    let climaxText = '';
    const characterMap = new Map<string, CharacterProfile>();
    const tslRawScenes: StoredRecapDraft['tslRawScenes'] = [];
    const ocrResults: OcrPageResult[] = [];
    const ocrMap = new Map<string, OcrPageResult>();
    let previousNarration = '';
    let startCluster = 0;

    if (resumeFromDraft) {
      const existingDraft = readStoredDraft(draftPath);
      if (
        existingDraft &&
        existingDraft.signature === signature &&
        existingDraft.completedClusters > 0 &&
        existingDraft.completedClusters < groups.length
      ) {
        startCluster = existingDraft.completedClusters;
        rollingSummary = existingDraft.rollingSummary || '';
        settingText = existingDraft.settingText || '';
        climaxText = existingDraft.climaxText || '';
        previousNarration = existingDraft.previousNarration || '';
        for (const ch of existingDraft.characters || []) {
          if (ch?.name) {
            characterMap.set(ch.name.trim().toLowerCase(), ch);
          }
        }
        tslRawScenes.push(...existingDraft.tslRawScenes);
        for (const ocr of existingDraft.ocrResults || []) {
          ocrResults.push(ocr);
          ocrMap.set(ocr.imageId, ocr);
        }
      }
    } else {
      clearRecapDraftCheckpoint(projectSlug, rootPath);
    }

    ocrSession = await createLocalOcrSession({
      appRoot: projectRoot,
      tessdataDir: portablePaths.tessdataDir,
      projectDir,
      languages: initialCfg.ocrLanguages,
    });

    for (let gIdx = startCluster; gIdx < groups.length; gIdx++) {
      await jobTracker.waitIfPausedOrAborted(signal);

      // Re-read hardware power preset live on every cluster so user changes apply immediately
      const liveCfg = getEffectiveAiConfig();
      const hwProfile = buildOllamaHardwareProfile(liveCfg.localAiPowerMode);
      const group = groups[gIdx];
      const basePct = Math.round(((gIdx + 1) / Math.max(1, groups.length)) * 96);

      jobTracker.updateProgress({
        stepIndex: 2,
        totalSteps: 3,
        stepLabel: `[Cụm ${gIdx + 1}/${groups.length} · Ch.${group[0].chapterNumber}] OCR + ${hwProfile.shortLabel}`,
        currentItem: gIdx + 1,
        totalItems: groups.length,
        percent: Math.max(4, basePct),
      });

      // Step A (Per-Cluster OCR): keep RAM low & save drafts immediately per cluster
      for (const img of group) {
        await jobTracker.waitIfPausedOrAborted(signal);
        if (!ocrMap.has(img.id)) {
          const item = await ocrSession.recognizeImage(img);
          ocrResults.push(item);
          ocrMap.set(img.id, item);
        }
      }

      // Step B (Resize <= 768px JPEG 78% before base64 encoding)
      const resizedImagesB64: string[] = [];
      if (useVision) {
        for (const img of group) {
          const { buffer } = await loadApprovedImageBuffer(
            img,
            projectRoot,
            projectDir
          );
          const optimized = await optimizeImageBufferForOllamaVision(buffer, {
            maxWidth: 768,
            qscale: 5,
          });
          resizedImagesB64.push(optimized.buffer.toString('base64'));
        }
      }

      const groupContext = group
        .map((img, i) => {
          const ocr = ocrMap.get(img.id);
          const snippet = (ocr?.text || '').slice(0, 240);
          return `Ảnh ${i + 1} (${img.id}, Ch.${img.chapterNumber} Tr.${img.pageIndex + 1}): Thoại OCR="${snippet || '(xem khung hình)'}"`;
        })
        .join('\n');

      const charactersList = Array.from(characterMap.values());
      const characterText = compactCharacterBible(charactersList, 12);
      const compactSummary = compactRollingSummary(rollingSummary, 900);
      const compactPrevNarration = previousNarration.slice(-260).trim();

      const buildUserPrompt = (slim = false) =>
        [
          `CỤM ${gIdx + 1}/${groups.length} (Chương ${group[0].chapterNumber})`,
          compactSummary
            ? `TRÍ NHỚ CUỐN CHIẾU TỪ ĐẦU ĐẾN TRƯỚC CỤM NÀY:\n${slim ? compactSummary.slice(-450) : compactSummary}`
            : 'ĐÂY LÀ CỤM MỞ ĐẦU CÂU CHUYỆN.',
          `NHÂN VẬT & XƯNG HÔ:\n${characterText}`,
          `DỮ LIỆU ${group.length} ẢNH TRONG CẢNH:\n${groupContext}`,
          compactPrevNarration
            ? `CÂU KỂ LIỀN TRƯỚC ĐÓ: "${compactPrevNarration}"`
            : '',
          styleHint ? `VĂN PHONG: ${styleHint.slice(0, 220)}` : '',
          `YÊU CẦU:\n1. Xuất ĐÚNG ${group.length} panel_beats theo đúng thứ tự image_id.\n2. Tiếng Việt văn nói giới trẻ tự nhiên, hài hước gần gũi, hơi tục nhẹ vui vẻ nhưng không phản cảm; CẤM TUYỆT ĐỐI từ "vcl" và "đéo".\n3. KHÔNG xuống dòng, KHÔNG tiêu đề/chú thích, chỉ dùng dấu chấm (.) hợp lý ngắt hơi.\n4. Cập nhật ngắn gọn rolling_summary_update (<= 2 câu nối tiếp cốt truyện mới nhất) và new_characters nếu có nhân vật mới.\n5. Trả về JSON thuần: {"panel_beats":[{"image_id":"...","cue_text":"..."}],"layout_mode":"vertical_cascade"|"spotlight_grid","mood":"calm"|"mystery"|"tense"|"action_climax"|"dramatic","rolling_summary_update":"...","setting_update":"...","climax_update":"...","new_characters":[{"name":"...","role":"...","pronouns":"..."}]}`,
        ]
          .filter(Boolean)
          .join('\n\n');

      let parsed: {
        panel_beats?: Array<{ image_id: string; cue_text: string }>;
        layout_mode?: string;
        mood?: string;
        rolling_summary_update?: string;
        setting_update?: string;
        climax_update?: string;
        new_characters?: CharacterProfile[];
      } = {};

      try {
        parsed = await callOllamaChatJson({
          host: liveCfg.ollamaHost,
          model: activeModel,
          signal,
          imagesBase64: useVision ? resizedImagesB64 : undefined,
          hardwareOptions: hwProfile.ollamaOptions,
          keepAlive: '30s',
          systemPrompt:
            'Bạn là biên kịch recap manga tiếng Việt văn nói giới trẻ hài hước tự nhiên, meme nhẹ, hơi tục nhẹ cho vui nhưng không thô bạo. CẤM TUYỆT ĐỐI từ "vcl" và "đéo". Chỉ xuất JSON thuần đúng cấu trúc.',
          userPrompt: buildUserPrompt(false),
        });
      } catch (clusterErr) {
        if (signal.aborted) throw clusterErr;
        // Auto self-healing retry: if context/vision payload overflowed, shrink to 512px or text-only OCR
        try {
          const slimB64: string[] = [];
          if (useVision) {
            for (const img of group) {
              const { buffer } = await loadApprovedImageBuffer(
                img,
                projectRoot,
                projectDir
              );
              const opt = await optimizeImageBufferForOllamaVision(buffer, {
                maxWidth: 512,
                qscale: 7,
              });
              slimB64.push(opt.buffer.toString('base64'));
            }
          }
          parsed = await callOllamaChatJson({
            host: liveCfg.ollamaHost,
            model: activeModel,
            signal,
            imagesBase64:
              useVision &&
              !(
                clusterErr instanceof Error &&
                /context|400|token|exceed/i.test(clusterErr.message)
              )
                ? slimB64
                : undefined,
            hardwareOptions: hwProfile.ollamaOptions,
            keepAlive: '30s',
            systemPrompt:
              'Biên kịch recap manga tiếng Việt hài hước tự nhiên, cấm "vcl"/"đéo". Xuất JSON thuần.',
            userPrompt: buildUserPrompt(true),
          });
        } catch (retryErr) {
          if (signal.aborted) throw retryErr;
          parsed = {};
        }
      }

      if (parsed.rolling_summary_update) {
        rollingSummary = compactRollingSummary(
          rollingSummary
            ? `${rollingSummary} ${parsed.rolling_summary_update}`
            : parsed.rolling_summary_update,
          900
        );
      }
      if (parsed.setting_update) {
        settingText = parsed.setting_update.trim();
      }
      if (parsed.climax_update) {
        climaxText = parsed.climax_update.trim();
      }
      if (Array.isArray(parsed.new_characters)) {
        for (const ch of parsed.new_characters) {
          if (!ch?.name) continue;
          const key = ch.name.trim().toLowerCase();
          const prev = characterMap.get(key);
          characterMap.set(key, {
            name: ch.name.trim(),
            role: (ch.role || prev?.role || 'Nhân vật').trim(),
            pronouns: (ch.pronouns || prev?.pronouns || 'cậu / anh').trim(),
            appearance:
              (ch.appearance || prev?.appearance || '').trim() || undefined,
            relationships:
              (ch.relationships || prev?.relationships || '').trim() ||
              undefined,
          });
        }
      }

      const beatMap = new Map<string, string>();
      if (Array.isArray(parsed.panel_beats)) {
        for (const b of parsed.panel_beats) {
          if (b?.image_id && b?.cue_text) {
            beatMap.set(b.image_id, sanitizeCleanScriptSegment(b.cue_text));
          }
        }
      }

      const fallbackBeats = buildFallbackBeatsForCluster(group, ocrMap);
      const orderedBeats = group.map((img, idx) => {
        const cue = beatMap.get(img.id) || fallbackBeats[idx].cue_text;
        return {
          image_id: img.id,
          cue_text: cue,
          weight: Math.max(8, cue.length + (idx === 0 ? 4 : 0)),
        };
      });

      const combinedText = orderedBeats
        .map((b) => b.cue_text)
        .join(' ')
        .replace(/\s{2,}/g, ' ')
        .trim();

      const validMoods = new Set<string>(Object.values(SceneMood));
      const mood = validMoods.has(parsed.mood || '')
        ? (parsed.mood as SceneMood)
        : SceneMood.TENSE;

      const altMode: FrameLayoutMode =
        gIdx % 2 === 0
          ? defaultFrameMode
          : defaultFrameMode === 'vertical_cascade'
            ? 'spotlight_grid'
            : 'vertical_cascade';
      const layoutMode = normalizeLayoutMode(parsed.layout_mode, altMode);

      tslRawScenes.push({
        chapter_index: group[0].chapterNumber,
        text_segment: combinedText,
        image_ids: group.map((img) => img.id),
        sub_beats: orderedBeats,
        layout_mode: layoutMode,
        mood,
      });
      previousNarration = combinedText;

      // Auto-save checkpoint immediately after every cluster so 100+ chapters never lose progress
      const completedImagesCount = tslRawScenes.reduce(
        (acc, sc) => acc + sc.image_ids.length,
        0
      );
      writeStoredDraft(draftPath, {
        signature,
        projectSlug: projectSlug || 'default-recap',
        completedClusters: gIdx + 1,
        totalClusters: groups.length,
        completedImages: completedImagesCount,
        totalImages: approvedImages.length,
        rollingSummary,
        settingText,
        climaxText,
        characters: Array.from(characterMap.values()),
        tslRawScenes,
        ocrResults,
        previousNarration,
        updatedAt: new Date().toISOString(),
      });

      if (gIdx < groups.length - 1) {
        await interruptibleThermalRest(hwProfile.thermalRestMs, signal);
      }
    }

    const charactersList = Array.from(characterMap.values());
    const tslDocument = buildTslDocument({
      projectName,
      aspectRatio: normalizeAspectRatio(aspectRatio, '16:9'),
      defaultFrameMode: normalizeLayoutMode(defaultFrameMode, 'spotlight_grid'),
      storySummary:
        rollingSummary ||
        'Diễn biến xuyên suốt các chương truyện theo trình tự thời gian liên tục.',
      setting:
        settingText || 'Bối cảnh chính xuyên suốt các chương truyện đã duyệt.',
      climax: climaxText || 'Cao trào kịch tính tăng dần qua từng phân cảnh.',
      characters: charactersList,
      segments: tslRawScenes,
      externalVoiceDurationMs,
      speed,
    });

    const cleanScriptText = buildCleanScriptText(tslDocument.scenes);

    if (projectDir) {
      const outputDir = path.join(projectDir, 'output');
      fs.mkdirSync(outputDir, { recursive: true });
      fs.writeFileSync(
        path.join(outputDir, 'latest-recap.tsl'),
        JSON.stringify(tslDocument, null, 2),
        'utf-8'
      );
      fs.writeFileSync(
        path.join(outputDir, 'kich-ban-sach.txt'),
        cleanScriptText,
        'utf-8'
      );
    }

    clearRecapDraftCheckpoint(projectSlug, rootPath);
    jobTracker.complete(
      `Hoàn tất Local AI (${activeModel}) — ${tslDocument.scenes.length} cảnh .TSL`
    );

    return {
      tslDocument,
      cleanScriptText,
      storySummary: tslDocument.story_summary,
      setting: tslDocument.setting || '',
      climax: tslDocument.climax || '',
      characters: tslDocument.characters,
      ocrResults,
      modelUsed: activeModel,
      resumedFromCluster: startCluster,
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Lỗi phân tích truyện bằng Ollama.';
    jobTracker.fail(msg);
    throw err;
  } finally {
    if (ocrSession) {
      await ocrSession.close().catch(() => {});
    }
  }
}
