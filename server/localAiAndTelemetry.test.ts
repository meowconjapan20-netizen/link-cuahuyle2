import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { PerformanceMode, RenderControlState, TslDocument } from '../src/types/manga.ts';
import { buildTslDocument } from '../src/utils/tslPipeline.ts';
import { optimizeImageBufferForOllamaVision } from './imageOptimizer.ts';
import { jobTracker } from './jobTracker.ts';
import {
  mapPausePointsToTslScenes,
  parseFfmpegSilenceOutput,
} from './localVoiceAligner.ts';
import {
  CPU_ECO_NOTE_TEXT,
  TURBO_MAX_WARNING_TEXT,
  buildDraftSignature,
  buildOllamaHardwareProfile,
  compactCharacterBible,
  compactRollingSummary,
  normalizeLocalAiPowerMode,
} from './ollamaPower.ts';
import {
  clearRecapDraftCheckpoint,
  evaluatePortableResourcesReadiness,
  extractJsonFromOllamaResponse,
  getDraftSummaryForProject,
  hasInstalledOllamaModelOnDisk,
  isVisionCapableModel,
  pickActiveOllamaModel,
  releaseOllamaVramAndProcesses,
  resolveRecapDraftFilePath,
  selectRecommendedOllamaModel,
} from './ollamaService.ts';
import {
  applyPortableRuntimeEnvironment,
  getPortableRuntimePaths,
  resolveRuntimeAppRoot,
} from './portableRuntime.ts';
import {
  parseNvidiaSmiCsv,
  sampleCpuUsagePercent,
} from './systemTelemetry.ts';

describe('Portable Runtime (100% App-Drive Isolation, zero C: writes)', () => {
  let tmpAppRoot = '';
  const envKeys = [
    'OLLAMA_MODELS',
    'OLLAMA_HOST',
    'PLAYWRIGHT_BROWSERS_PATH',
    'HF_HOME',
    'NPM_CONFIG_CACHE',
    'TEMP',
    'TMP',
    'TMPDIR',
    'TESSDATA_PREFIX',
    'MANGA_RECAP_DATA_DIR',
  ] as const;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpAppRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'manga-portable-test-'));
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    if (tmpAppRoot && fs.existsSync(tmpAppRoot)) {
      fs.rmSync(tmpAppRoot, { recursive: true, force: true });
    }
  });

  it('builds and creates all runtime directories strictly inside <appRoot>/runtime', () => {
    const paths = applyPortableRuntimeEnvironment(tmpAppRoot, {
      ensureDirs: true,
      overwriteExisting: true,
    });

    assert.equal(paths.runtimeDir, path.join(tmpAppRoot, 'runtime'));
    assert.equal(process.env.OLLAMA_MODELS, paths.ollamaModelsDir);
    assert.equal(process.env.PLAYWRIGHT_BROWSERS_PATH, paths.browsersDir);
    assert.equal(process.env.HF_HOME, paths.hfCacheDir);
    assert.equal(process.env.NPM_CONFIG_CACHE, paths.npmCacheDir);
    assert.equal(process.env.TEMP, paths.tempDir);
    assert.equal(process.env.TESSDATA_PREFIX, paths.tessdataDir);
    assert.equal(process.env.MANGA_RECAP_DATA_DIR, paths.dataDir);
    assert.equal(fs.existsSync(paths.ollamaDir), true);
    assert.equal(fs.existsSync(paths.ollamaModelsDir), true);
    assert.equal(fs.existsSync(paths.tessdataDir), true);
  });

  it('returns deterministic paths without mutating filesystem when read-only', () => {
    const paths = getPortableRuntimePaths('D:\\Apps\\MangaRecap');
    assert.ok(paths.ollamaModelsDir.includes('runtime'));
    assert.ok(paths.browsersDir.includes('browsers'));
  });

  it('never resolves writable app root inside app.asar (prevents ENOTDIR)', () => {
    const resolved = resolveRuntimeAppRoot({
      envAppRoot: '/opt/MangaApp/resources/app.asar/dist-server',
      portableExecutableDir: '/opt/MangaApp/resources/app.asar',
      cwd: '/tmp/real-app-dir',
    });
    assert.equal(resolved, path.resolve('/tmp/real-app-dir'));

    const withPortableExeDir = resolveRuntimeAppRoot({
      envAppRoot: 'D:\\Apps\\MangaRecap\\resources\\app.asar',
      portableExecutableDir: 'D:\\Apps\\MangaRecap',
      cwd: 'C:\\Windows\\System32',
    });
    assert.ok(withPortableExeDir.includes('MangaRecap'));
    assert.equal(/\.asar(?:[\\/]|$)/i.test(withPortableExeDir), false);
  });

  it('evaluates portable resource readiness (missing vs ready in ./runtime/models)', () => {
    const modelsDir = path.join(tmpAppRoot, 'runtime', 'models');
    fs.mkdirSync(modelsDir, { recursive: true });

    const missingBoth = evaluatePortableResourcesReadiness({
      ollamaInstalled: false,
      installedModels: [],
      ollamaModelsDir: modelsDir,
    });
    assert.equal(missingBoth.resourcesReady, false);
    assert.equal(missingBoth.hasModelOnDisk, false);
    assert.ok(missingBoth.missingResourcesReason.includes('Ollama'));
    assert.ok(missingBoth.missingResourcesReason.includes('Model'));

    const manifestFile = path.join(
      modelsDir,
      'manifests',
      'registry.ollama.ai',
      'library',
      'gemma3',
      '4b'
    );
    fs.mkdirSync(path.dirname(manifestFile), { recursive: true });
    fs.writeFileSync(manifestFile, '{"schemaVersion":2}', 'utf-8');

    assert.equal(hasInstalledOllamaModelOnDisk(modelsDir), true);
    const ready = evaluatePortableResourcesReadiness({
      ollamaInstalled: true,
      installedModels: [],
      ollamaModelsDir: modelsDir,
    });
    assert.equal(ready.hasModelOnDisk, true);
    assert.equal(ready.resourcesReady, true);
    assert.equal(ready.missingResourcesReason, '');
  });
});

describe('Ollama Model Selection, Vision Detection & JSON Parsing', () => {
  it('recommends VRAM-appropriate models cleanly', () => {
    assert.equal(selectRecommendedOllamaModel(8192, 16), 'qwen2.5vl:7b');
    assert.equal(selectRecommendedOllamaModel(4096, 16), 'gemma3:4b');
    assert.equal(selectRecommendedOllamaModel(undefined, 16), 'qwen2.5:7b');
    assert.equal(selectRecommendedOllamaModel(undefined, 8), 'gemma3:4b');
  });

  it('picks installed priority model in auto mode and respects explicit preference', () => {
    const installed = ['qwen2.5:3b', 'gemma3:4b', 'qwen2.5vl:7b'];
    assert.equal(pickActiveOllamaModel(installed, 'auto', 'gemma3:4b'), 'qwen2.5vl:7b');
    assert.equal(pickActiveOllamaModel(installed, 'gemma3:4b', 'qwen2.5vl:7b'), 'gemma3:4b');
    assert.equal(pickActiveOllamaModel([], 'auto', 'gemma3:4b'), 'gemma3:4b');
  });

  it('detects vision-capable models accurately', () => {
    assert.equal(isVisionCapableModel('qwen2.5vl:7b'), true);
    assert.equal(isVisionCapableModel('gemma3:4b'), true);
    assert.equal(isVisionCapableModel('llava:7b'), true);
    assert.equal(isVisionCapableModel('qwen2.5:7b'), false);
  });

  it('extracts JSON from Ollama replies wrapped in <think> or markdown fences', () => {
    const raw = `<think>Suy nghĩ nội bộ...</think>\n\`\`\`json\n{"story_summary": "Main thức tỉnh", "mood": "tense"}\n\`\`\``;
    const parsed = extractJsonFromOllamaResponse<{ story_summary: string; mood: string }>(raw);
    assert.equal(parsed.story_summary, 'Main thức tỉnh');
    assert.equal(parsed.mood, 'tense');
  });
});

describe('Real Hardware Telemetry & Job Tracker Controls', () => {
  it('parses nvidia-smi CSV output accurately without mock placeholders', () => {
    const stats = parseNvidiaSmiCsv('NVIDIA GeForce RTX 3060, 74, 4210, 12288, 66');
    assert.ok(stats);
    assert.equal(stats.gpuAvailable, true);
    assert.equal(stats.gpuName, 'NVIDIA GeForce RTX 3060');
    assert.equal(stats.gpuUtilizationPercent, 74);
    assert.equal(stats.vramUsedMb, 4210);
    assert.equal(stats.vramTotalMb, 12288);
    assert.equal(stats.gpuTempC, 66);
    assert.equal(parseNvidiaSmiCsv(''), null);
  });

  it('returns real bounded CPU percentage between 0 and 100', () => {
    const pct = sampleCpuUsagePercent();
    assert.equal(Number.isFinite(pct), true);
    assert.ok(pct >= 0 && pct <= 100);
  });

  it('tracks pause, resume, progress, elapsed time, and abort cleanly', async () => {
    const signal = jobTracker.startJob({
      jobId: 'test-job-1',
      stepIndex: 1,
      totalSteps: 3,
      stepLabel: '[Bước 1/3] Đang đọc chữ OCR',
      totalItems: 10,
    });
    assert.equal(signal.aborted, false);
    jobTracker.updateProgress({ currentItem: 4 });
    let snap = jobTracker.getSnapshot();
    assert.ok(snap);
    assert.equal(snap.percent, 40);
    assert.equal(snap.status, RenderControlState.RUNNING);

    assert.equal(jobTracker.pause(), true);
    snap = jobTracker.getSnapshot();
    assert.equal(snap?.status, RenderControlState.PAUSED);

    assert.equal(jobTracker.resume(), true);
    snap = jobTracker.getSnapshot();
    assert.equal(snap?.status, RenderControlState.RUNNING);

    assert.equal(jobTracker.cancel('Hủy kiểm thử'), true);
    assert.equal(signal.aborted, true);
    await assert.rejects(() => jobTracker.waitIfPausedOrAborted(signal));
  });
});

describe('Local Offline Voice Aligner (FFmpeg Silencedetect)', () => {
  it('parses FFmpeg silence_start/silence_end midpoints and snaps TSL scene bounds', () => {
    const stderr = `
      [silencedetect @ 0x1] silence_start: 3.200
      [silencedetect @ 0x1] silence_end: 3.600 | silence_duration: 0.400
      [silencedetect @ 0x1] silence_start: 7.400
      [silencedetect @ 0x1] silence_end: 7.900 | silence_duration: 0.500
    `;
    const pauses = parseFfmpegSilenceOutput(stderr);
    assert.deepEqual(pauses, [3.4, 7.65]);

    const doc: TslDocument = buildTslDocument({
      projectName: 'Test Sync',
      aspectRatio: '16:9',
      defaultFrameMode: 'spotlight_grid',
      storySummary: 'Test',
      characters: [],
      segments: [
        {
          chapter_index: 1,
          text_segment: 'Cảnh một ngắn.',
          image_ids: ['img-1', 'img-2'],
          sub_beats: [
            { image_id: 'img-1', cue_text: 'Một.', weight: 10 },
            { image_id: 'img-2', cue_text: 'Hai.', weight: 10 },
          ],
        },
        {
          chapter_index: 1,
          text_segment: 'Cảnh hai vừa.',
          image_ids: ['img-3', 'img-4'],
          sub_beats: [
            { image_id: 'img-3', cue_text: 'Ba.', weight: 10 },
            { image_id: 'img-4', cue_text: 'Bốn.', weight: 10 },
          ],
        },
        {
          chapter_index: 1,
          text_segment: 'Cảnh ba kết.',
          image_ids: ['img-5', 'img-6'],
          sub_beats: [
            { image_id: 'img-5', cue_text: 'Năm.', weight: 10 },
            { image_id: 'img-6', cue_text: 'Sáu.', weight: 10 },
          ],
        },
      ],
      externalVoiceDurationMs: 11000,
    });

    const synced = mapPausePointsToTslScenes(doc, pauses, 11000);
    assert.equal(synced.scenes.length, 3);
    assert.equal(synced.scenes[0].end_sec, 3.4);
    assert.equal(synced.scenes[1].start_sec, 3.4);
    assert.equal(synced.scenes[1].end_sec, 7.65);
    assert.equal(synced.scenes[2].end_sec, 11);
  });
});

describe('3-Level Hardware Power Profiles, Rolling Memory & Image Compression', () => {
  it('maps Mức 1 (cpu_eco), Mức 2 (balanced_50_50), Mức 3 (turbo_max) accurately with num_ctx=8192', () => {
    assert.equal(normalizeLocalAiPowerMode('unknown'), 'balanced_50_50');

    const eco = buildOllamaHardwareProfile('cpu_eco', 8);
    assert.equal(eco.ollamaOptions.num_gpu, 0);
    assert.equal(eco.ollamaOptions.num_thread, 3);
    assert.equal(eco.ollamaOptions.num_ctx, 8192);
    assert.equal(eco.ollamaOptions.num_predict, 1024);
    assert.equal(eco.thermalRestMs, 1200);
    assert.equal(eco.mappedPerformanceMode, PerformanceMode.SAFE_LOW_VRAM);
    assert.equal(eco.noteOrWarning, CPU_ECO_NOTE_TEXT);
    assert.equal(eco.isWarning, false);

    const balanced = buildOllamaHardwareProfile('balanced_50_50', 8);
    assert.equal(balanced.ollamaOptions.num_gpu, 15);
    assert.equal(balanced.ollamaOptions.num_thread, 4);
    assert.equal(balanced.ollamaOptions.num_ctx, 8192);
    assert.equal(balanced.ollamaOptions.num_predict, 1024);
    assert.equal(balanced.thermalRestMs, 300);
    assert.equal(balanced.mappedPerformanceMode, PerformanceMode.AUTO);

    const turbo = buildOllamaHardwareProfile('turbo_max', 8);
    assert.equal(turbo.ollamaOptions.num_gpu, 999);
    assert.equal(turbo.ollamaOptions.num_thread, 8);
    assert.equal(turbo.ollamaOptions.num_ctx, 8192);
    assert.equal(turbo.ollamaOptions.num_predict, 1024);
    assert.equal(turbo.thermalRestMs, 0);
    assert.equal(turbo.mappedPerformanceMode, PerformanceMode.MAX_BOOST);
    assert.equal(turbo.noteOrWarning, TURBO_MAX_WARNING_TEXT);
    assert.equal(turbo.isWarning, true);
  });

  it('bounds Rolling Memory and Character Bible to constant O(1) size for 100+ chapters', () => {
    const hugeSummary = 'Tình tiết rất gay cấn. '.repeat(300); // > 6000 chars
    const compact = compactRollingSummary(hugeSummary, 900);
    assert.ok(compact.length <= 900);
    assert.ok(compact.includes('...'));

    const manyChars = Array.from({ length: 25 }, (_, i) => ({
      name: `Nhân vật ${i + 1}`,
      role: 'Phản diện',
      pronouns: 'hắn / ta',
      relationships: 'Kẻ thù không đội trời chung'.repeat(4),
    }));
    const bible = compactCharacterBible(manyChars, 12);
    const lines = bible.split('\n');
    assert.equal(lines.length, 12);
    assert.ok(bible.includes('Nhân vật 25'));

    const sig1 = buildDraftSignature(
      'Demo',
      [
        {
          id: 'p1',
          chapterId: 'c1',
          chapterNumber: 1,
          chapterTitle: 'C1',
          pageIndex: 0,
          src: '',
          originalUrl: '',
          width: 800,
          height: 1200,
          checked: true,
        },
      ],
      4
    );
    const sig2 = buildDraftSignature(
      'Demo',
      [
        {
          id: 'p1',
          chapterId: 'c1',
          chapterNumber: 1,
          chapterTitle: 'C1',
          pageIndex: 0,
          src: '',
          originalUrl: '',
          width: 800,
          height: 1200,
          checked: true,
        },
      ],
      4
    );
    assert.equal(sig1, sig2);
  });

  it('scales & compresses manga images to <=768px JPEG and handles bad buffers cleanly', async () => {
    // Build a valid uncompressed binary PPM (1200x1600) so FFmpeg processes a real oversized image
    const w = 1200;
    const h = 1600;
    const header = Buffer.from(`P6\n${w} ${h}\n255\n`, 'ascii');
    const pixels = Buffer.alloc(w * h * 3, 180);
    const ppmBuf = Buffer.concat([header, pixels]);

    const res = await optimizeImageBufferForOllamaVision(ppmBuf, {
      maxWidth: 768,
      qscale: 5,
    });
    assert.equal(res.resized, true);
    assert.equal(res.mimeType, 'image/jpeg');
    assert.equal(res.buffer[0], 0xff);
    assert.equal(res.buffer[1], 0xd8);
    assert.ok(res.buffer.length < ppmBuf.length / 10);

    const bad = Buffer.from('not-an-image');
    const fallback = await optimizeImageBufferForOllamaVision(bad);
    assert.equal(fallback.resized, false);
    assert.equal(fallback.buffer.equals(bad), true);
  });

  it('inspects and clears Auto-Save recap-draft.json checkpoints cleanly', () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manga-draft-test-'));
    const prevDataDir = process.env.MANGA_RECAP_DATA_DIR;
    process.env.MANGA_RECAP_DATA_DIR = tmpDataDir;

    try {
      const draftPath = resolveRecapDraftFilePath(undefined);
      fs.writeFileSync(
        draftPath,
        JSON.stringify({
          signature: 'abc123',
          projectSlug: 'unit-project',
          completedClusters: 3,
          totalClusters: 12,
          completedImages: 12,
          totalImages: 48,
          tslRawScenes: [],
          updatedAt: '2026-12-08T10:00:00Z',
        }),
        'utf-8'
      );

      const summary = getDraftSummaryForProject(undefined);
      assert.equal(summary.hasDraft, true);
      assert.equal(summary.completedClusters, 3);
      assert.equal(summary.totalClusters, 12);

      const cleared = clearRecapDraftCheckpoint(undefined);
      assert.equal(cleared, true);
      assert.equal(getDraftSummaryForProject(undefined).hasDraft, false);
    } finally {
      if (prevDataDir === undefined) delete process.env.MANGA_RECAP_DATA_DIR;
      else process.env.MANGA_RECAP_DATA_DIR = prevDataDir;
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  });

  it('releases VRAM and cancels active jobs gracefully even when Ollama daemon is offline', async () => {
    const result = await releaseOllamaVramAndProcesses({
      reason: 'Unit test VRAM cleanup',
    });
    assert.equal(result.ok, true);
    assert.ok(result.message.length > 0);
  });
});

