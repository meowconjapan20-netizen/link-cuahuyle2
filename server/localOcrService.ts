import fs from 'node:fs';
import path from 'node:path';
import { createWorker } from 'tesseract.js';
import { MangaImage, OcrPageResult } from '../src/types/manga.ts';
import { loadApprovedImageBuffer } from './geminiService.ts';
import { jobTracker } from './jobTracker.ts';

function normalizeOcrText(raw: string): string {
  return (raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 1200);
}

export interface LocalOcrSession {
  engineUsed: 'tesseract_offline' | 'vision_direct';
  recognizeImage: (img: MangaImage) => Promise<OcrPageResult>;
  close: () => Promise<void>;
}

/**
 * Opens one reusable offline Tesseract OCR worker inside `tessdataDir`
 * so 100+ chapter pipelines can OCR 4-5 images per cluster and checkpoint immediately.
 */
export async function createLocalOcrSession(params: {
  appRoot: string;
  tessdataDir: string;
  projectDir?: string;
  languages?: string;
}): Promise<LocalOcrSession> {
  const { appRoot, tessdataDir, projectDir, languages = 'eng+jpn+kor' } = params;
  fs.mkdirSync(tessdataDir, { recursive: true });

  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  const langCandidates = [languages, 'eng'].filter(
    (v, i, arr) => v && arr.indexOf(v) === i
  );

  for (const langSet of langCandidates) {
    try {
      worker = await createWorker(langSet, 1, {
        cachePath: path.resolve(tessdataDir),
        cacheMethod: 'write',
      });
      break;
    } catch {
      worker = null;
    }
  }

  const engineUsed: 'tesseract_offline' | 'vision_direct' = worker
    ? 'tesseract_offline'
    : 'vision_direct';

  return {
    engineUsed,
    async recognizeImage(img: MangaImage): Promise<OcrPageResult> {
      let text = '';
      let confidence = 0;

      if (worker) {
        try {
          const { buffer } = await loadApprovedImageBuffer(
            img,
            appRoot,
            projectDir
          );
          const recognized = await worker.recognize(buffer);
          text = normalizeOcrText(recognized.data?.text || '');
          confidence = Math.round(recognized.data?.confidence || 0);
        } catch {
          text = '';
          confidence = 0;
        }
      }

      return {
        imageId: img.id,
        chapterNumber: img.chapterNumber,
        pageIndex: img.pageIndex,
        text,
        confidence,
        engine: engineUsed,
      };
    },
    async close(): Promise<void> {
      if (worker) {
        await worker.terminate().catch(() => {});
        worker = null;
      }
    },
  };
}

/**
 * Step A (Local Offline OCR):
 * Uses tesseract.js with traineddata cached strictly inside `tessdataDir`
 * (`<appRoot>/runtime/tessdata`) so nothing writes to Drive C.
 */
export async function runLocalOfflineOcrBatch(params: {
  images: MangaImage[];
  appRoot: string;
  tessdataDir: string;
  projectDir?: string;
  languages?: string;
  signal?: AbortSignal;
}): Promise<{
  results: OcrPageResult[];
  ocrMap: Map<string, OcrPageResult>;
  engineUsed: 'tesseract_offline' | 'vision_direct';
}> {
  const {
    images,
    appRoot,
    tessdataDir,
    projectDir,
    languages = 'eng+jpn+kor',
    signal,
  } = params;

  fs.mkdirSync(tessdataDir, { recursive: true });
  const results: OcrPageResult[] = [];
  const ocrMap = new Map<string, OcrPageResult>();

  if (images.length === 0) {
    return { results, ocrMap, engineUsed: 'tesseract_offline' };
  }

  const session = await createLocalOcrSession({
    appRoot,
    tessdataDir,
    projectDir,
    languages,
  });

  try {
    for (let idx = 0; idx < images.length; idx++) {
      await jobTracker.waitIfPausedOrAborted(signal);
      const img = images[idx];
      const pct = Math.max(
        2,
        Math.min(35, Math.round(((idx + 1) / images.length) * 35))
      );
      jobTracker.updateProgress({
        stepIndex: 1,
        totalSteps: 3,
        stepLabel: `[Bước 1/3] Đang đọc chữ ảnh ${idx + 1}/${images.length}`,
        currentItem: idx + 1,
        totalItems: images.length,
        percent: pct,
      });

      const item = await session.recognizeImage(img);
      results.push(item);
      ocrMap.set(img.id, item);
    }
  } finally {
    await session.close();
  }

  return { results, ocrMap, engineUsed: session.engineUsed };
}
