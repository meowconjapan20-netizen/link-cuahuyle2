import 'dotenv/config';
import { execFile, spawn } from 'node:child_process';
import express from 'express';
import ffmpegStaticPath from 'ffmpeg-static';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  AiProvider,
  ChapterInput,
  FrameLayoutMode,
  MangaImage,
  PerformanceMode,
  ProjectWorkspace,
  TslDocument,
  VideoAspectRatio,
} from './src/types/manga.ts';
import {
  filterApprovedImages,
  formatChapterFolderName,
  formatPageFileName,
  slugifyWindowsFolderName,
  sortChaptersByNumber,
} from './src/utils/mangaPipeline.ts';
import {
  normalizeAspectRatio,
  normalizeLayoutMode,
  tslDocumentToRecapScenes,
} from './src/utils/tslPipeline.ts';
import {
  alignExternalVoiceWithTsl,
  analyzeMangaRecapTsl,
  loadApprovedImageBuffer,
} from './server/geminiService.ts';
import { detectHardwareCapabilities } from './server/hardwareDetector.ts';
import { jobTracker } from './server/jobTracker.ts';
import { alignExternalVoiceLocally } from './server/localVoiceAligner.ts';
import {
  buildOllamaHardwareProfile,
  normalizeLocalAiPowerMode,
} from './server/ollamaPower.ts';
import {
  analyzeMangaRecapWithOllama,
  clearRecapDraftCheckpoint,
  getDraftSummaryForProject,
  getLocalAiStatusSnapshot,
  releaseOllamaProcessesOnExitSync,
  releaseOllamaVramAndProcesses,
  startPortableOllamaBootstrap,
} from './server/ollamaService.ts';
import {
  applyPortableRuntimeEnvironment,
  resolveRuntimeAppRoot,
} from './server/portableRuntime.ts';
import {
  ensureProjectFolderTree,
  resolveProjectDiskDir,
  resolveSafeProjectImageFile,
} from './server/projectPaths.ts';
import {
  assertSafePublicUrl,
  getBrowserRuntimeInfo,
  getDomainSessionHeaders,
  scrapeSingleChapter,
} from './server/scraper.ts';
import {
  getEffectiveAiConfig,
  getEffectiveGeminiApiKey,
  getSafeSettingsSnapshot,
  writeAppSettings,
} from './server/settingsStore.ts';
import { collectRealSystemTelemetry } from './server/systemTelemetry.ts';
import { buildZipBuffer, ZipEntryInput } from './server/zipArchive.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_ROOT = resolveRuntimeAppRoot();

const RESOURCES_DIR = (() => {
  const explicit = process.env.MANGA_RECAP_RESOURCES_DIR?.trim();
  if (explicit && fs.existsSync(path.join(explicit, 'dist', 'index.html'))) {
    return path.resolve(explicit);
  }
  if (fs.existsSync(path.resolve(__dirname, 'dist', 'index.html'))) {
    return __dirname;
  }
  if (fs.existsSync(path.resolve(__dirname, '..', 'dist', 'index.html'))) {
    return path.resolve(__dirname, '..');
  }
  return APP_ROOT;
})();

const PORTABLE_PATHS = applyPortableRuntimeEnvironment(APP_ROOT, {
  ensureDirs: true,
  overwriteExisting: false,
});

const PORT = Number.parseInt(process.env.PORT || '3000', 10);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '60mb' }));

  // 1. Real 1-second Hardware & Job Telemetry Endpoint (CPU, RAM, GPU/VRAM/Temp, Job Progress)
  app.get('/api/system-telemetry', async (_req, res) => {
    try {
      const snapshot = await collectRealSystemTelemetry();
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Telemetry error',
      });
    }
  });

  // 1a. Multi-GPU Hardware & Thermal Guardrail Status Endpoint
  app.get('/api/system/hardware-status', async (req, res) => {
    const mem = process.memoryUsage();
    const rawMode = String(req.query.mode || PerformanceMode.AUTO);
    const mode = Object.values(PerformanceMode).includes(
      rawMode as PerformanceMode
    )
      ? (rawMode as PerformanceMode)
      : PerformanceMode.AUTO;

    const hw = await detectHardwareCapabilities(mode);
    const browserInfo = getBrowserRuntimeInfo();
    res.json({
      ...hw,
      browserEngine: browserInfo.label,
      nodeHeapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      nodeRssMb: Math.round(mem.rss / (1024 * 1024)),
      maxCachedImages: mode === PerformanceMode.SAFE_LOW_VRAM ? 2 : 3,
      maxConcurrentTasks: 2,
      thermalRestMs:
        mode === PerformanceMode.SAFE_LOW_VRAM
          ? 250
          : mode === PerformanceMode.MAX_BOOST
            ? 150
            : 200,
    });
  });

  // 1b. Local Portable Ollama + Offline OCR Status & Bootstrap Installer
  app.get('/api/local-ai/status', async (_req, res) => {
    try {
      const status = await getLocalAiStatusSnapshot(APP_ROOT);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không kiểm tra được Local AI.',
      });
    }
  });

  app.post('/api/local-ai/bootstrap', (req, res) => {
    try {
      const model =
        typeof req.body?.model === 'string' ? req.body.model : undefined;
      const state = startPortableOllamaBootstrap(APP_ROOT, model);
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Không thể khởi chạy cài đặt Ollama Portable.',
      });
    }
  });

  app.post('/api/local-ai/release-vram', async (req, res) => {
    try {
      const reason =
        typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const result = await releaseOllamaVramAndProcesses({ reason });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể xả VRAM và dừng tiến trình Ollama.',
      });
    }
  });

  // 1b-2. Open Local App / Runtime Folder in Windows Explorer (strict allowlist)
  app.post('/api/open-install-folder', (req, res) => {
    try {
      const targetKey = req.body?.target === 'app' ? 'app' : 'runtime';
      const targetDir =
        targetKey === 'app' ? PORTABLE_PATHS.appRoot : PORTABLE_PATHS.runtimeDir;
      fs.mkdirSync(targetDir, { recursive: true });

      const opener =
        process.platform === 'win32'
          ? 'explorer.exe'
          : process.platform === 'darwin'
            ? 'open'
            : 'xdg-open';

      try {
        const child = spawn(opener, [targetDir], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.on('error', () => {});
        child.unref();
      } catch {
        // Headless container without GUI file manager still returns path cleanly
      }

      res.json({
        opened: true,
        platform: process.platform,
        path: targetDir,
        appRoot: PORTABLE_PATHS.appRoot,
        runtimeDir: PORTABLE_PATHS.runtimeDir,
      });
    } catch (err) {
      res.status(500).json({
        opened: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể mở thư mục cài đặt.',
      });
    }
  });

  // 1c. Live Job Control (Pause / Resume / Immediate Cancel)
  app.post('/api/jobs/pause', (_req, res) => {
    const ok = jobTracker.pause();
    res.json({ ok, activeJob: jobTracker.getSnapshot() });
  });

  app.post('/api/jobs/resume', (_req, res) => {
    const ok = jobTracker.resume();
    res.json({ ok, activeJob: jobTracker.getSnapshot() });
  });

  app.post('/api/jobs/cancel', (req, res) => {
    const reason =
      typeof req.body?.reason === 'string'
        ? req.body.reason
        : 'Đã hủy tác vụ theo yêu cầu người dùng.';
    const ok = jobTracker.cancel(reason);
    res.json({ ok, activeJob: jobTracker.getSnapshot() });
  });

  // 1d. Local settings.json API (Ollama primary + optional Gemini)
  app.get('/api/settings', (_req, res) => {
    res.json(getSafeSettingsSnapshot());
  });

  app.post('/api/settings', (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const aiProvider =
        body.aiProvider === 'ollama' || body.aiProvider === 'gemini'
          ? (body.aiProvider as AiProvider)
          : undefined;
      const ollamaHost =
        typeof body.ollamaHost === 'string' ? body.ollamaHost : undefined;
      const ollamaModel =
        typeof body.ollamaModel === 'string' ? body.ollamaModel : undefined;
      const ocrLanguages =
        typeof body.ocrLanguages === 'string' ? body.ocrLanguages : undefined;
      const geminiApiKey =
        typeof body.geminiApiKey === 'string' ? body.geminiApiKey : undefined;
      const clearApiKey = body.clearApiKey === true;
      const defaultRootPath =
        typeof body.defaultRootPath === 'string' ? body.defaultRootPath : undefined;
      const alwaysAskSaveLocation =
        typeof body.alwaysAskSaveLocation === 'boolean'
          ? body.alwaysAskSaveLocation
          : undefined;
      const localAiPowerMode =
        body.localAiPowerMode === 'cpu_eco' ||
        body.localAiPowerMode === 'balanced_50_50' ||
        body.localAiPowerMode === 'turbo_max'
          ? normalizeLocalAiPowerMode(body.localAiPowerMode)
          : undefined;

      const snapshot = writeAppSettings({
        aiProvider,
        ollamaHost,
        ollamaModel,
        ocrLanguages,
        geminiApiKey,
        clearApiKey,
        defaultRootPath,
        alwaysAskSaveLocation,
        localAiPowerMode,
      });

      const hwProfile = buildOllamaHardwareProfile(snapshot.localAiPowerMode);

      res.json({
        saved: true,
        ...snapshot,
        mappedPerformanceMode: hwProfile.mappedPerformanceMode,
      });
    } catch (err) {
      res.status(500).json({
        saved: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể lưu cấu hình vào settings.json.',
      });
    }
  });

  // 1e. Auto-Save Draft Checkpoint inspection & reset (Rolling Memory across 100+ chapters)
  app.get('/api/ai/draft', (req, res) => {
    try {
      const projectSlug =
        typeof req.query.projectSlug === 'string'
          ? req.query.projectSlug
          : undefined;
      const rootPath =
        typeof req.query.rootPath === 'string' ? req.query.rootPath : undefined;
      const summary = getDraftSummaryForProject(projectSlug, rootPath);
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        hasDraft: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không kiểm tra được bản nháp tiến độ.',
      });
    }
  });

  app.delete('/api/ai/draft', (req, res) => {
    try {
      const projectSlug =
        typeof req.query.projectSlug === 'string'
          ? req.query.projectSlug
          : typeof req.body?.projectSlug === 'string'
            ? req.body.projectSlug
            : undefined;
      const rootPath =
        typeof req.query.rootPath === 'string'
          ? req.query.rootPath
          : typeof req.body?.rootPath === 'string'
            ? req.body.rootPath
            : undefined;
      const cleared = clearRecapDraftCheckpoint(projectSlug, rootPath);
      res.json({ ok: true, cleared });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể xóa bản nháp tiến độ.',
      });
    }
  });

  // 2. Native Windows 11 Directory Picker Bridge
  app.post('/api/system/pick-directory', async (_req, res) => {
    if (process.platform !== 'win32') {
      res.json({
        supported: false,
        path: null,
        message: 'Hộp thoại hệ điều hành khả dụng trên Windows 11 cục bộ.',
      });
      return;
    }

    try {
      const psScript = `
        Add-Type -AssemblyName System.Windows.Forms
        $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
        $dialog.Description = "Chọn thư mục gốc lưu các dự án Manga Auto-Recap Studio"
        $dialog.UseDescriptionForTitle = $true
        if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
          Write-Output $dialog.SelectedPath
        }
      `;
      const { stdout } = await execFileAsync(
        'powershell',
        ['-NoProfile', '-STA', '-Command', psScript],
        { timeout: 60000 }
      );
      const selected = stdout.trim();
      res.json({
        supported: true,
        path: selected || null,
      });
    } catch (err) {
      res.status(500).json({
        supported: false,
        error:
          err instanceof Error ? err.message : 'Không thể mở hộp thoại thư mục Windows.',
      });
    }
  });

  // 3. Local Project Disk Sync
  app.post('/api/projects/save', async (req, res) => {
    try {
      const project = req.body?.project as ProjectWorkspace | undefined;
      if (!project || !project.id || !project.name) {
        res.status(400).json({ error: 'Thiếu dữ liệu dự án hợp lệ.' });
        return;
      }

      const safeSlug = slugifyWindowsFolderName(
        project.folderSlug || project.name
      );
      const targetDir = resolveProjectDiskDir(safeSlug, project.rootPath);
      ensureProjectFolderTree(targetDir);

      const manifestPath = path.join(targetDir, 'project.json');
      fs.writeFileSync(manifestPath, JSON.stringify(project, null, 2), 'utf-8');

      res.json({
        saved: true,
        diskPath: targetDir,
      });
    } catch (err) {
      res.status(500).json({
        saved: false,
        error: err instanceof Error ? err.message : 'Không thể ghi dự án ra đĩa.',
      });
    }
  });

  // 4. 2-Layer Hybrid Multi-Chapter Scraper
  app.post('/api/scrape-chapters', async (req, res) => {
    try {
      const rawChapters = Array.isArray(req.body?.chapters)
        ? (req.body.chapters as ChapterInput[])
        : [];
      const projectSlug =
        typeof req.body?.projectSlug === 'string'
          ? req.body.projectSlug
          : undefined;
      const rootPath =
        typeof req.body?.rootPath === 'string'
          ? req.body.rootPath
          : undefined;

      if (rawChapters.length === 0) {
        res.status(400).json({ error: 'Danh sách chương đang trống.' });
        return;
      }

      const sortedChapters = sortChaptersByNumber(rawChapters);
      let resolvedProjectDir = resolveProjectDiskDir(projectSlug, rootPath);
      const chapterResults: Array<{
        chapterId: string;
        status: 'done' | 'error';
        crawlerLayer?: 'html_fast' | 'headless_browser';
        images: MangaImage[];
        error?: string;
      }> = [];

      for (const chapter of sortedChapters) {
        try {
          const scraped = await scrapeSingleChapter(chapter, projectSlug, rootPath);
          resolvedProjectDir = scraped.projectDir;
          chapterResults.push({
            chapterId: chapter.id,
            status: 'done',
            crawlerLayer: scraped.crawlerLayer,
            images: scraped.images,
          });
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Lỗi không xác định khi quét chương';
          chapterResults.push({
            chapterId: chapter.id,
            status: 'error',
            images: [],
            error: message,
          });
        }
      }

      res.json({
        chapters: sortedChapters,
        projectDir: resolvedProjectDir,
        results: chapterResults,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Lỗi máy chủ quét truyện';
      res.status(500).json({ error: message });
    }
  });

  // 4b. Safe Local Project Image Server
  app.get('/api/project-image', (req, res) => {
    try {
      const projectSlug = String(req.query.projectSlug || '');
      const rootPath =
        typeof req.query.rootPath === 'string' ? req.query.rootPath : undefined;
      const rel = String(req.query.rel || '');

      const projectDir = resolveProjectDiskDir(projectSlug, rootPath);
      const safeFile = resolveSafeProjectImageFile(projectDir, rel);
      if (!safeFile || !fs.existsSync(safeFile)) {
        res.status(404).send('Không tìm thấy ảnh cục bộ trên ổ cứng');
        return;
      }

      const ext = path.extname(safeFile).toLowerCase();
      const contentType =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : 'image/jpeg';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      fs.createReadStream(safeFile).pipe(res);
    } catch {
      res.status(400).send('Yêu cầu ảnh cục bộ không hợp lệ');
    }
  });

  // 5. Session-Aware CORS-Free Image Proxy
  app.get('/api/image-proxy', async (req, res) => {
    try {
      const rawUrl = String(req.query.url || '');
      const rawReferer = String(req.query.referer || '');
      const safeUrl = assertSafePublicUrl(rawUrl);

      let refererOrigin = safeUrl.origin;
      let refererHeader = safeUrl.origin + '/';
      if (rawReferer) {
        try {
          const safeRef = assertSafePublicUrl(rawReferer);
          refererOrigin = safeRef.origin;
          refererHeader = safeRef.toString();
        } catch {
          // fallback to target origin
        }
      }

      const sessionHeaders = getDomainSessionHeaders(refererOrigin);
      const headers: Record<string, string> = {
        'User-Agent': sessionHeaders.userAgent,
        Referer: sessionHeaders.referer || refererHeader,
      };
      if (sessionHeaders.cookieHeader) {
        headers.Cookie = sessionHeaders.cookieHeader;
      }

      const upstream = await fetch(safeUrl.toString(), { headers });

      if (!upstream.ok) {
        res.status(upstream.status).send('Failed to fetch remote image');
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) {
        res.status(415).send('Upstream response is not an image');
        return;
      }

      const buffer = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Image proxy error';
      res.status(400).send(msg);
    }
  });

  // 6. 2-Tier Deep Manga Analysis -> Local AI Unlimited (Ollama + Offline OCR) or Optional Gemini
  app.post('/api/ai/analyze-recap', async (req, res) => {
    try {
      const chapters = Array.isArray(req.body?.chapters)
        ? (req.body.chapters as ChapterInput[])
        : [];
      const incomingImages = Array.isArray(req.body?.images)
        ? (req.body.images as MangaImage[])
        : [];
      const styleHint =
        typeof req.body?.styleHint === 'string' ? req.body.styleHint : '';
      const speed =
        typeof req.body?.speed === 'number' ? req.body.speed : 1.0;
      const projectName =
        typeof req.body?.projectName === 'string'
          ? req.body.projectName
          : 'Manga Recap Project';
      const aspectRatio: VideoAspectRatio = normalizeAspectRatio(
        req.body?.aspectRatio,
        '16:9'
      );
      const defaultFrameMode: FrameLayoutMode = normalizeLayoutMode(
        req.body?.defaultFrameMode,
        'spotlight_grid'
      );
      const preferredGroupSize: 4 | 5 =
        req.body?.preferredGroupSize === 5 ? 5 : 4;
      const externalVoiceDurationMs =
        typeof req.body?.externalVoiceDurationMs === 'number' &&
        req.body.externalVoiceDurationMs > 0
          ? req.body.externalVoiceDurationMs
          : null;
      const projectSlug =
        typeof req.body?.projectSlug === 'string'
          ? req.body.projectSlug
          : undefined;
      const rootPath =
        typeof req.body?.rootPath === 'string'
          ? req.body.rootPath
          : undefined;

      const aiCfg = getEffectiveAiConfig();
      const requestedProvider: AiProvider =
        req.body?.provider === 'gemini' || req.body?.provider === 'ollama'
          ? (req.body.provider as AiProvider)
          : aiCfg.aiProvider;

      const approvedImages = filterApprovedImages(incomingImages);
      if (approvedImages.length === 0) {
        res.status(400).json({
          error:
            'Không có bức ảnh nào được chọn để phân tích. Vui lòng giữ tích chọn ít nhất 1 trang truyện.',
        });
        return;
      }

      const sortedChapters = sortChaptersByNumber(chapters);

      if (requestedProvider === 'gemini') {
        const result = await analyzeMangaRecapTsl({
          projectName,
          chapters: sortedChapters,
          approvedImages,
          styleHint,
          aspectRatio,
          defaultFrameMode,
          preferredGroupSize,
          externalVoiceDurationMs,
          speed,
          projectRoot: APP_ROOT,
          projectSlug,
          rootPath,
        });

        const scenes = tslDocumentToRecapScenes(
          result.tslDocument,
          approvedImages,
          sortedChapters
        );

        res.json({
          provider: 'gemini',
          modelUsed: 'gemini-2.5-flash',
          scenes,
          tslDocument: result.tslDocument,
          cleanScriptText: result.cleanScriptText,
          storySummary: result.storySummary,
          setting: result.setting,
          climax: result.climax,
          characters: result.characters,
        });
        return;
      }

      const resumeFromDraft = req.body?.resumeFromDraft !== false;

      // Default: 100% Local AI Vô hạn lần (Offline OCR + Ollama)
      const result = await analyzeMangaRecapWithOllama({
        projectName,
        chapters: sortedChapters,
        approvedImages,
        styleHint,
        aspectRatio,
        defaultFrameMode,
        preferredGroupSize,
        externalVoiceDurationMs,
        speed,
        projectRoot: APP_ROOT,
        projectSlug,
        rootPath,
        resumeFromDraft,
      });

      const scenes = tslDocumentToRecapScenes(
        result.tslDocument,
        approvedImages,
        sortedChapters
      );

      res.json({
        provider: 'ollama',
        modelUsed: result.modelUsed,
        ocrCount: result.ocrResults.length,
        resumedFromCluster: result.resumedFromCluster,
        scenes,
        tslDocument: result.tslDocument,
        cleanScriptText: result.cleanScriptText,
        storySummary: result.storySummary,
        setting: result.setting,
        climax: result.climax,
        characters: result.characters,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Lỗi khi phân tích kịch bản bằng AI cục bộ.';
      res.status(500).json({ error: message });
    }
  });

  // 7. External Audio Sync -> Offline FFmpeg Pause/Envelope Sync (default) or Optional Gemini Audio Sync
  app.post('/api/ai/sync-external-voice', async (req, res) => {
    try {
      const audioBase64 =
        typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
      const mimeType =
        typeof req.body?.mimeType === 'string' && req.body.mimeType.startsWith('audio/')
          ? req.body.mimeType
          : 'audio/mpeg';
      const durationMs =
        typeof req.body?.durationMs === 'number' ? req.body.durationMs : 0;
      const tslDocument = req.body?.tslDocument as TslDocument | undefined;
      const chapters = Array.isArray(req.body?.chapters)
        ? (req.body.chapters as ChapterInput[])
        : [];
      const approvedImages = filterApprovedImages(
        Array.isArray(req.body?.images) ? (req.body.images as MangaImage[]) : []
      );

      if (!audioBase64 || durationMs <= 0) {
        res.status(400).json({ error: 'Thiếu dữ liệu âm thanh voice ngoài hợp lệ.' });
        return;
      }
      if (!tslDocument || !Array.isArray(tslDocument.scenes) || tslDocument.scenes.length === 0) {
        res.status(400).json({ error: 'Thiếu dữ liệu .TSL để căn khớp mốc thời gian.' });
        return;
      }

      const aiCfg = getEffectiveAiConfig();
      const useGeminiSync =
        aiCfg.aiProvider === 'gemini' && Boolean(getEffectiveGeminiApiKey());

      let alignedDoc: TslDocument;
      let syncMode: 'local_ffmpeg' | 'gemini' = 'local_ffmpeg';
      let detectedPauses = 0;

      if (useGeminiSync) {
        alignedDoc = await alignExternalVoiceWithTsl({
          audioBase64,
          mimeType,
          durationMs,
          tslDocument,
        });
        syncMode = 'gemini';
      } else {
        const localRes = await alignExternalVoiceLocally({
          audioBase64,
          mimeType,
          durationMs,
          tslDocument,
          tempRootDir: PORTABLE_PATHS.tempDir,
        });
        alignedDoc = localRes.tslDocument;
        detectedPauses = localRes.detectedPauses;
      }

      const sortedChapters = sortChaptersByNumber(chapters);
      const scenes = tslDocumentToRecapScenes(
        alignedDoc,
        approvedImages,
        sortedChapters
      );

      res.json({
        syncMode,
        detectedPauses,
        tslDocument: alignedDoc,
        scenes,
        alignedCount: alignedDoc.scenes.length,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Không thể phân tích âm thanh voice ngoài.';
      res.status(500).json({ error: message });
    }
  });

  // 8. Export White-Background Canvas Video as Real MP4 (FFmpeg H.264 + AAC inside portable temp)
  app.post('/api/video/convert-mp4', async (req, res) => {
    const ffmpegBin =
      (ffmpegStaticPath && fs.existsSync(ffmpegStaticPath) ? ffmpegStaticPath : null) ||
      'ffmpeg';

    fs.mkdirSync(PORTABLE_PATHS.tempDir, { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(PORTABLE_PATHS.tempDir, 'manga-mp4-'));
    const inputPath = path.join(tmpDir, 'input.webm');
    const outputPath = path.join(tmpDir, 'output.mp4');

    try {
      const videoBase64 =
        typeof req.body?.videoBase64 === 'string' ? req.body.videoBase64 : '';
      const hasAudio = req.body?.hasAudio === true;
      if (!videoBase64) {
        res.status(400).json({ error: 'Thiếu dữ liệu video để chuyển sang MP4.' });
        return;
      }

      const cleanB64 = videoBase64.includes(',')
        ? videoBase64.split(',').pop() || ''
        : videoBase64;
      fs.writeFileSync(inputPath, Buffer.from(cleanB64, 'base64'));

      const args = [
        '-y',
        '-i',
        inputPath,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-r',
        '30',
        ...(hasAudio ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']),
        '-movflags',
        '+faststart',
        outputPath,
      ];

      await execFileAsync(ffmpegBin, args, { timeout: 120000 });
      const mp4Buffer = fs.readFileSync(outputPath);

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="manga-recap-white-bg.mp4"'
      );
      res.send(mp4Buffer);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể đóng gói file MP4 bằng FFmpeg.';
      res.status(500).json({ error: msg });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 9. Export Filtered Manga Images Folder as Ordered ZIP for CapCut
  app.post('/api/export/filtered-images-zip', async (req, res) => {
    try {
      const incomingImages = Array.isArray(req.body?.images)
        ? (req.body.images as MangaImage[])
        : [];
      const projectSlug =
        typeof req.body?.projectSlug === 'string'
          ? slugifyWindowsFolderName(req.body.projectSlug)
          : 'manga-recap';
      const rootPath =
        typeof req.body?.rootPath === 'string' ? req.body.rootPath : undefined;

      const approvedImages = filterApprovedImages(incomingImages);
      if (approvedImages.length === 0) {
        res.status(400).json({ error: 'Không có ảnh đã duyệt nào để đóng gói.' });
        return;
      }

      const projectDir = resolveProjectDiskDir(projectSlug, rootPath);
      const entries: ZipEntryInput[] = [];

      for (let idx = 0; idx < approvedImages.length; idx++) {
        const img = approvedImages[idx];
        try {
          const { buffer, ext } = await loadApprovedImageBuffer(
            img,
            APP_ROOT,
            projectDir
          );
          const chapterDir = formatChapterFolderName(img.chapterNumber);
          const seqPrefix = String(idx + 1).padStart(3, '0');
          const fileName = `${seqPrefix}_${formatPageFileName(img.pageIndex, ext)}`;
          entries.push({
            name: `${projectSlug}-anh-da-loc/${chapterDir}/${fileName}`,
            data: buffer,
          });
        } catch {
          // skip unreadable single image instead of failing entire zip
        }
      }

      if (entries.length === 0) {
        res.status(404).json({ error: 'Không thể tải dữ liệu ảnh đã lọc để nén ZIP.' });
        return;
      }

      const zipBuf = buildZipBuffer(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${projectSlug}-anh-da-loc.zip"`
      );
      res.send(zipBuf);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Lỗi đóng gói thư mục ảnh đã lọc.';
      res.status(500).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(RESOURCES_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Manga Auto-Recap Studio server running at http://localhost:${PORT}`
    );
  });

  let shuttingDown = false;
  const handleGracefulShutdown = async (signalName: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await releaseOllamaVramAndProcesses({
        reason: `Ứng dụng đang đóng (${signalName}) — xả sạch VRAM & dừng tiến trình AI.`,
      });
    } catch {
      releaseOllamaProcessesOnExitSync();
    }
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      releaseOllamaProcessesOnExitSync();
      process.exit(0);
    }, 1500).unref();
  };

  process.on('SIGINT', () => void handleGracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => void handleGracefulShutdown('SIGTERM'));
  process.on('SIGHUP', () => void handleGracefulShutdown('SIGHUP'));
  process.on('exit', () => {
    releaseOllamaProcessesOnExitSync();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  releaseOllamaProcessesOnExitSync();
  process.exit(1);
});
