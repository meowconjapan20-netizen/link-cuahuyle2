import fs from 'node:fs';
import path from 'node:path';

export interface PortableRuntimePaths {
  appRoot: string;
  runtimeDir: string;
  ollamaDir: string;
  ollamaExePath: string;
  ollamaModelsDir: string;
  browsersDir: string;
  hfCacheDir: string;
  npmCacheDir: string;
  tempDir: string;
  tessdataDir: string;
  dataDir: string;
  projectsDir: string;
}

/**
 * Resolves the real writable application root directory next to the `.exe` or project root.
 * NEVER resolves inside `app.asar` to prevent `ENOTDIR: not a directory` errors on Windows.
 */
export function resolveRuntimeAppRoot(options?: {
  envAppRoot?: string;
  portableExecutableDir?: string;
  cwd?: string;
}): string {
  const candidates = [
    options?.envAppRoot ?? process.env.MANGA_RECAP_APP_ROOT,
    options?.portableExecutableDir ?? process.env.PORTABLE_EXECUTABLE_DIR,
    options?.cwd ?? process.cwd(),
  ];

  for (const raw of candidates) {
    const trimmed = (raw || '').trim();
    if (!trimmed) continue;
    const resolved = path.resolve(trimmed);
    // Reject any path sitting inside an asar archive
    if (/\.asar(?:[\\/]|$)/i.test(resolved)) {
      continue;
    }
    return resolved;
  }

  return path.resolve(process.cwd());
}

export function getPortableRuntimePaths(appRoot: string): PortableRuntimePaths {
  const resolvedRoot = resolveRuntimeAppRoot({ envAppRoot: appRoot });
  const runtimeDir = path.join(resolvedRoot, 'runtime');
  const ollamaDir = path.join(runtimeDir, 'ollama');
  const ollamaExeName = process.platform === 'win32' ? 'ollama.exe' : 'ollama';

  return {
    appRoot: resolvedRoot,
    runtimeDir,
    ollamaDir,
    ollamaExePath: path.join(ollamaDir, ollamaExeName),
    ollamaModelsDir: path.join(runtimeDir, 'models'),
    browsersDir: path.join(runtimeDir, 'browsers'),
    hfCacheDir: path.join(runtimeDir, 'hf-cache'),
    npmCacheDir: path.join(runtimeDir, 'npm-cache'),
    tempDir: path.join(runtimeDir, 'temp'),
    tessdataDir: path.join(runtimeDir, 'tessdata'),
    dataDir: path.join(runtimeDir, 'data'),
    projectsDir: path.join(resolvedRoot, 'projects'),
  };
}

/**
 * Ensures all runtime, cache, model, browser, and temp directories live inside
 * `<appRoot>/runtime/` (e.g. on Drive D or E) rather than polluting Drive C / User AppData or app.asar.
 */
export function applyPortableRuntimeEnvironment(
  appRoot: string,
  options?: { ensureDirs?: boolean; overwriteExisting?: boolean }
): PortableRuntimePaths {
  const paths = getPortableRuntimePaths(appRoot);
  const ensureDirs = options?.ensureDirs ?? true;
  const overwrite = options?.overwriteExisting ?? false;

  if (ensureDirs) {
    for (const dir of [
      paths.runtimeDir,
      paths.ollamaDir,
      paths.ollamaModelsDir,
      paths.browsersDir,
      paths.hfCacheDir,
      paths.npmCacheDir,
      paths.tempDir,
      paths.tessdataDir,
      paths.dataDir,
      paths.projectsDir,
    ]) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const assignments: Record<string, string> = {
    MANGA_RECAP_APP_ROOT: paths.appRoot,
    OLLAMA_MODELS: paths.ollamaModelsDir,
    OLLAMA_HOST: '127.0.0.1:11434',
    OLLAMA_KEEP_ALIVE: '30s',
    PLAYWRIGHT_BROWSERS_PATH: paths.browsersDir,
    HF_HOME: paths.hfCacheDir,
    NPM_CONFIG_CACHE: paths.npmCacheDir,
    TEMP: paths.tempDir,
    TMP: paths.tempDir,
    TMPDIR: paths.tempDir,
    TESSDATA_PREFIX: paths.tessdataDir,
    MANGA_RECAP_DATA_DIR: paths.dataDir,
  };

  for (const [key, val] of Object.entries(assignments)) {
    if (overwrite || !process.env[key]?.trim()) {
      process.env[key] = val;
    }
  }

  return paths;
}

export function getPortableEnvSnapshot(
  paths: PortableRuntimePaths
): Record<string, string> {
  return {
    MANGA_RECAP_APP_ROOT: process.env.MANGA_RECAP_APP_ROOT || paths.appRoot,
    OLLAMA_MODELS: process.env.OLLAMA_MODELS || paths.ollamaModelsDir,
    OLLAMA_HOST: process.env.OLLAMA_HOST || '127.0.0.1:11434',
    OLLAMA_KEEP_ALIVE: process.env.OLLAMA_KEEP_ALIVE || '30s',
    PLAYWRIGHT_BROWSERS_PATH:
      process.env.PLAYWRIGHT_BROWSERS_PATH || paths.browsersDir,
    HF_HOME: process.env.HF_HOME || paths.hfCacheDir,
    NPM_CONFIG_CACHE: process.env.NPM_CONFIG_CACHE || paths.npmCacheDir,
    TEMP: process.env.TEMP || paths.tempDir,
    TMP: process.env.TMP || paths.tempDir,
    TESSDATA_PREFIX: process.env.TESSDATA_PREFIX || paths.tessdataDir,
  };
}
