const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFile, execFileSync, spawn } = require('node:child_process');

// Resolve real writable APP_ROOT:
// - If packaged (`app.isPackaged === true`): use PORTABLE_EXECUTABLE_DIR (for Portable .exe)
//   or path.dirname(app.getPath('exe')) (for NSIS installed / unpacked .exe on Drive D/E)
// - If dev mode: use process.cwd()
// NEVER use `__dirname` inside `resources/app` or `app.asar` for runtime/temp/output folders!
function resolveWritableAppRoot() {
  if (app.isPackaged) {
    if (process.env.PORTABLE_EXECUTABLE_DIR && process.env.PORTABLE_EXECUTABLE_DIR.trim()) {
      return path.resolve(process.env.PORTABLE_EXECUTABLE_DIR);
    }
    return path.dirname(app.getPath('exe'));
  }
  return process.cwd();
}

const APP_ROOT = resolveWritableAppRoot();
const RESOURCES_ROOT = app.isPackaged ? app.getAppPath() : process.cwd();

const runtimeDir = path.join(APP_ROOT, 'runtime');
const ollamaDir = path.join(runtimeDir, 'ollama');
const modelsDir = path.join(runtimeDir, 'models');
const browsersDir = path.join(runtimeDir, 'browsers');
const hfCacheDir = path.join(runtimeDir, 'hf-cache');
const npmCacheDir = path.join(runtimeDir, 'npm-cache');
const tempDir = path.join(runtimeDir, 'temp');
const tessdataDir = path.join(runtimeDir, 'tessdata');
const dataDir = path.join(runtimeDir, 'data');
const electronDataDir = path.join(runtimeDir, 'electron-data');

for (const dir of [
  runtimeDir,
  ollamaDir,
  modelsDir,
  browsersDir,
  hfCacheDir,
  npmCacheDir,
  tempDir,
  tessdataDir,
  dataDir,
  electronDataDir,
]) {
  fs.mkdirSync(dir, { recursive: true });
}

process.env.MANGA_RECAP_APP_ROOT = APP_ROOT;
process.env.MANGA_RECAP_RESOURCES_DIR = RESOURCES_ROOT;
process.env.OLLAMA_MODELS = modelsDir;
process.env.OLLAMA_HOST = '127.0.0.1:11434';
process.env.OLLAMA_KEEP_ALIVE = '30s';
process.env.PLAYWRIGHT_BROWSERS_PATH = browsersDir;
process.env.HF_HOME = hfCacheDir;
process.env.NPM_CONFIG_CACHE = npmCacheDir;
process.env.TEMP = tempDir;
process.env.TMP = tempDir;
process.env.TMPDIR = tempDir;
process.env.TESSDATA_PREFIX = tessdataDir;
process.env.MANGA_RECAP_DATA_DIR = dataDir;

app.setPath('userData', electronDataDir);
app.setPath('temp', tempDir);

// Enable GPU Hardware Acceleration on Windows 11 (Multi-GPU: NVIDIA RTX 3050+, AMD Radeon, Intel Arc)
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

let mainWindow = null;
let serverProcess = null;

function startLocalBridgeServer() {
  const bundledCandidates = [
    path.join(RESOURCES_ROOT, 'dist-server', 'server.mjs'),
    path.join(APP_ROOT, 'dist-server', 'server.mjs'),
    path.join(__dirname, '..', 'dist-server', 'server.mjs'),
  ];
  const bundledServer = bundledCandidates.find((p) => fs.existsSync(p));

  const env = {
    ...process.env,
    PORT: '3000',
    NODE_ENV: 'production',
    MANGA_RECAP_APP_ROOT: APP_ROOT,
    MANGA_RECAP_RESOURCES_DIR: RESOURCES_ROOT,
    OLLAMA_MODELS: modelsDir,
    OLLAMA_HOST: '127.0.0.1:11434',
    OLLAMA_KEEP_ALIVE: '30s',
    PLAYWRIGHT_BROWSERS_PATH: browsersDir,
    HF_HOME: hfCacheDir,
    NPM_CONFIG_CACHE: npmCacheDir,
    TEMP: tempDir,
    TMP: tempDir,
    TMPDIR: tempDir,
    TESSDATA_PREFIX: tessdataDir,
    MANGA_RECAP_DATA_DIR: dataDir,
  };

  if (bundledServer) {
    serverProcess = spawn(process.execPath, [bundledServer], {
      cwd: APP_ROOT,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'inherit',
    });
  } else {
    serverProcess = spawn(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['tsx', 'server.ts'],
      {
        cwd: APP_ROOT,
        env,
        stdio: 'inherit',
      }
    );
  }
}

function waitForServerReady(url, maxWaitMs = 15000) {
  const start = Date.now();
  return new Promise((resolve) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => {
        if (Date.now() - start >= maxWaitMs) {
          resolve(false);
        } else {
          setTimeout(check, 250);
        }
      });
      req.setTimeout(1000, () => {
        req.destroy();
      });
    };
    check();
  });
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#0B0E14',
    title: 'App Tự Recap Manga — Manga Auto-Recap Studio (Local AI Portable)',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  await waitForServerReady('http://127.0.0.1:3000/api/system-telemetry');
  if (mainWindow) {
    mainWindow.loadURL('http://localhost:3000');
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  startLocalBridgeServer();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

function postJsonQuick(url, bodyObj, timeoutMs = 1200) {
  return new Promise((resolve) => {
    try {
      const payload = JSON.stringify(bodyObj);
      const req = http.request(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
          timeout: timeoutMs,
        },
        (res) => {
          res.resume();
          resolve(true);
        }
      );
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.write(payload);
      req.end();
    } catch {
      resolve(false);
    }
  });
}

function getJsonQuick(url, timeoutMs = 1000) {
  return new Promise((resolve) => {
    try {
      const req = http.get(url, { timeout: timeoutMs }, (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(raw));
          } catch {
            resolve(null);
          }
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
    } catch {
      resolve(null);
    }
  });
}

function killWindowsAiWorkerProcessesSync() {
  if (process.platform !== 'win32') return;
  for (const imgName of ['ollama.exe', 'ollama_llama_server.exe', 'ffmpeg.exe']) {
    try {
      execFileSync('taskkill', ['/F', '/IM', imgName, '/T'], {
        stdio: 'ignore',
        timeout: 1500,
      });
    } catch {
      // ignore if not running
    }
  }
}

let isCleaningUpBeforeQuit = false;
let hasFinishedCleanup = false;

async function releaseVramAndKillWorkers() {
  if (hasFinishedCleanup) return;
  hasFinishedCleanup = true;

  // 1. Ask local Node bridge & Ollama directly to release VRAM (keep_alive: 0)
  await postJsonQuick('http://127.0.0.1:3000/api/local-ai/release-vram', {
    reason: 'Đang đóng ứng dụng desktop — xả VRAM tức thì.',
  });

  const psData = await getJsonQuick('http://127.0.0.1:11434/api/ps');
  if (psData && Array.isArray(psData.models)) {
    await Promise.all(
      psData.models.map((m) =>
        postJsonQuick('http://127.0.0.1:11434/api/generate', {
          model: m.name || m.model,
          prompt: '',
          stream: false,
          keep_alive: 0,
        })
      )
    );
  }

  // 2. Kill local server child process
  if (serverProcess && !serverProcess.killed) {
    try {
      serverProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
  }

  // 3. Force kill background Ollama / FFmpeg processes on Windows
  if (process.platform === 'win32') {
    await Promise.all(
      ['ollama.exe', 'ollama_llama_server.exe', 'ffmpeg.exe'].map(
        (imgName) =>
          new Promise((resolve) => {
            execFile(
              'taskkill',
              ['/F', '/IM', imgName, '/T'],
              { timeout: 1500 },
              () => resolve()
            );
          })
      )
    );
  }
}

app.on('before-quit', (event) => {
  if (hasFinishedCleanup) {
    killWindowsAiWorkerProcessesSync();
    return;
  }
  if (!isCleaningUpBeforeQuit) {
    isCleaningUpBeforeQuit = true;
    event.preventDefault();
    Promise.race([
      releaseVramAndKillWorkers(),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]).finally(() => {
      killWindowsAiWorkerProcessesSync();
      app.exit(0);
    });
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  } else {
    releaseVramAndKillWorkers();
  }
});
