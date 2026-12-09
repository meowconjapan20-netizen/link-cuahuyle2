import {
  ChapterInput,
  CharacterProfile,
  FrameLayoutMode,
  MangaImage,
  MotionPreset,
  RecapScene,
  SceneMood,
  TslDocument,
  TslScene,
  TslSubBeat,
  VideoAspectRatio,
} from '../types/manga';
import {
  estimateVietnameseSpeechDurationMs,
  selectMotionPreset,
} from './mangaPipeline';

export const TSL_BACKGROUND_COLOR = '#FFFFFF' as const;

const BANNED_VCL_REGEX =
  /(?<![\p{L}\p{N}])v[\s._*-]*c[\s._*-]*l+(?![\p{L}\p{N}])/giu;
const BANNED_DEO_EXACT_REGEX =
  /(?<![\p{L}\p{N}])(?:đ|d)[\s._*-]*(?:[éèẻẽẹ]|e[\s._*-]*\*|\*)[\s._*-]*o+(?![\p{L}\p{N}])/giu;
const BANNED_DEO_PUNCT_REGEX =
  /(?<![\p{L}\p{N}])(?:đ|d)[._*-]+e[._*-]*o+(?![\p{L}\p{N}])/giu;

export function roundToSec(ms: number): number {
  return Math.round((ms / 1000) * 1000) / 1000;
}

export function normalizeLayoutMode(
  raw: unknown,
  fallback: FrameLayoutMode = 'spotlight_grid'
): FrameLayoutMode {
  if (raw === 'vertical_cascade' || raw === 'stack_vertical') {
    return 'vertical_cascade';
  }
  if (raw === 'spotlight_grid' || raw === 'multi_panel_grid') {
    return 'spotlight_grid';
  }
  return fallback;
}

export function normalizeAspectRatio(
  raw: unknown,
  fallback: VideoAspectRatio = '16:9'
): VideoAspectRatio {
  if (raw === '4:3') return '4:3';
  if (raw === '21:9' || raw === 'landscape_wide') return '21:9';
  if (raw === '16:9') return '16:9';
  return fallback;
}

export function containsBannedWords(text: string): boolean {
  BANNED_VCL_REGEX.lastIndex = 0;
  BANNED_DEO_EXACT_REGEX.lastIndex = 0;
  BANNED_DEO_PUNCT_REGEX.lastIndex = 0;
  return (
    BANNED_VCL_REGEX.test(text) ||
    BANNED_DEO_EXACT_REGEX.test(text) ||
    BANNED_DEO_PUNCT_REGEX.test(text)
  );
}

/**
 * Strips banned words ("vcl", "đéo" and variants), newlines, markdown headers,
 * and bracketed notes to produce clean continuous Vietnamese narration.
 */
export function sanitizeCleanScriptSegment(raw: string): string {
  if (!raw) return '';

  let cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/^\s*#{1,6}\s+/g, '')
    .replace(/\[(?:cảnh|scene|chương|chapter|ghi chú|note)[^\]]*\]/gi, '')
    .replace(/\((?:chú thích|ghi chú|note)[^)]*\)/gi, '')
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
    .replace(BANNED_VCL_REGEX, 'quá trời')
    .replace(BANNED_DEO_EXACT_REGEX, 'không hề')
    .replace(BANNED_DEO_PUNCT_REGEX, 'không hề')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (cleaned && !/[.!?…]$/.test(cleaned)) {
    cleaned += '.';
  }
  return cleaned;
}

/**
 * Joins all scenes into ONE continuous plain-text block
 * (NO newlines, NO headers, NO explanations) ready for voice generation or reading.
 */
export function buildCleanScriptText(
  scenes: Array<{ text_segment?: string; noi_dung_cau?: string }>
): string {
  const parts = scenes
    .map((s) => sanitizeCleanScriptSegment(s.text_segment ?? s.noi_dung_cau ?? ''))
    .filter(Boolean);
  return parts
    .join(' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Groups approved manga images sequentially into groups of 4-5 images per scene.
 */
export function groupImagesForTslScenes(
  approvedImages: MangaImage[],
  preferredGroupSize: 4 | 5 = 4
): MangaImage[][] {
  if (approvedImages.length === 0) return [];
  if (approvedImages.length <= 5) {
    return [approvedImages];
  }

  const groups: MangaImage[][] = [];
  let cursor = 0;
  const total = approvedImages.length;

  while (cursor < total) {
    const remaining = total - cursor;
    if (remaining <= 5) {
      groups.push(approvedImages.slice(cursor));
      break;
    }
    if (remaining === 6 || remaining === 7 || remaining === 8) {
      groups.push(approvedImages.slice(cursor, cursor + 4));
      groups.push(approvedImages.slice(cursor + 4));
      break;
    }
    if (remaining === 9 || remaining === 10) {
      groups.push(approvedImages.slice(cursor, cursor + 5));
      groups.push(approvedImages.slice(cursor + 5));
      break;
    }

    const take = preferredGroupSize === 5 ? 5 : 4;
    groups.push(approvedImages.slice(cursor, cursor + take));
    cursor += take;
  }

  return groups;
}

/**
 * Splits approved manga images into batches of 8-10 images for Tier 1 deep analysis
 * to prevent oversized multimodal payloads and 503 errors.
 */
export function batchImagesForDeepAnalysis(
  approvedImages: MangaImage[],
  batchSize: 8 | 9 | 10 = 9
): MangaImage[][] {
  const safeSize = Math.max(8, Math.min(10, batchSize));
  const batches: MangaImage[][] = [];
  for (let i = 0; i < approvedImages.length; i += safeSize) {
    batches.push(approvedImages.slice(i, i + safeSize));
  }
  return batches;
}

export function getCanvasDimensionsForAspectRatio(
  aspectRatio: VideoAspectRatio
): { width: number; height: number; label: string } {
  switch (aspectRatio) {
    case '4:3':
      return { width: 1440, height: 1080, label: '4:3 Chuẩn (1440×1080)' };
    case '21:9':
      return { width: 2560, height: 1080, label: '21:9 Ngang rộng (2560×1080)' };
    case '16:9':
    default:
      return { width: 1920, height: 1080, label: '16:9 Full HD (1920×1080)' };
  }
}

export function computeTimeWeightFromText(text: string): number {
  const clean = text.trim();
  if (!clean) return 10;
  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  return Math.max(8, Math.round(wordCount * 2 + clean.length * 0.25));
}

function buildTimedSubBeatsForScene(
  rawBeats: TslSubBeat[],
  fallbackImageIds: string[],
  cleanText: string,
  startMs: number,
  endMs: number
): TslSubBeat[] {
  const sourceBeats: Array<{ image_id: string; cue_text: string; weight: number }> =
    rawBeats && rawBeats.length > 0
      ? rawBeats.map((b) => ({
          image_id: b.image_id,
          cue_text: sanitizeCleanScriptSegment(b.cue_text || cleanText),
          weight: Math.max(1, Number.isFinite(b.weight) ? b.weight : Math.max(1, (b.cue_text || cleanText).length)),
        }))
      : fallbackImageIds.map((imgId) => ({
          image_id: imgId,
          cue_text: cleanText,
          weight: Math.max(1, Math.round(cleanText.length / Math.max(1, fallbackImageIds.length))),
        }));

  if (sourceBeats.length === 0) return [];
  const totalWeight = sourceBeats.reduce((a, b) => a + b.weight, 0);
  const sceneDur = Math.max(400, endMs - startMs);

  let beatCursor = startMs;
  return sourceBeats.map((beat, idx) => {
    const isLast = idx === sourceBeats.length - 1;
    const dur = isLast
      ? Math.max(100, endMs - beatCursor)
      : Math.max(100, Math.round((beat.weight / totalWeight) * sceneDur));
    const bStart = beatCursor;
    const bEnd = isLast ? endMs : Math.min(endMs, bStart + dur);
    beatCursor = bEnd;
    return {
      image_id: beat.image_id,
      cue_text: beat.cue_text,
      weight: beat.weight,
      start_ms: bStart,
      end_ms: bEnd,
      start_sec: roundToSec(bStart),
      end_sec: roundToSec(bEnd),
    };
  });
}

export function allocateTslTimings(
  doc: TslDocument,
  externalVoiceDurationMs: number | null,
  speed = 1.0
): TslDocument {
  const scenes = doc.scenes;
  if (scenes.length === 0) {
    return {
      ...doc,
      total_scenes: 0,
      external_voice_duration_sec:
        externalVoiceDurationMs && externalVoiceDurationMs > 0
          ? roundToSec(externalVoiceDurationMs)
          : null,
      scenes: [],
    };
  }

  const weights = scenes.map((s) =>
    Math.max(
      1,
      Number.isFinite(s.weight) && s.weight > 0
        ? s.weight
        : computeTimeWeightFromText(s.text_segment)
    )
  );
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  const estimatedTotalMs = scenes.reduce(
    (acc, sc) => acc + estimateVietnameseSpeechDurationMs(sc.text_segment, speed),
    0
  );
  const targetTotalMs =
    externalVoiceDurationMs && externalVoiceDurationMs > 500
      ? Math.round(externalVoiceDurationMs)
      : estimatedTotalMs;

  let cursorMs = 0;
  const timedScenes: TslScene[] = scenes.map((sc, idx) => {
    const cleanText = sanitizeCleanScriptSegment(sc.text_segment);
    const weight = weights[idx];
    const isLast = idx === scenes.length - 1;
    const durationMs = isLast
      ? Math.max(400, targetTotalMs - cursorMs)
      : Math.max(400, Math.round((weight / totalWeight) * targetTotalMs));

    const startMs = cursorMs;
    const endMs = isLast
      ? Math.max(startMs + 400, targetTotalMs)
      : startMs + durationMs;
    cursorMs = endMs;

    const timedBeats = buildTimedSubBeatsForScene(
      sc.sub_beats,
      sc.image_ids,
      cleanText,
      startMs,
      endMs
    );

    return {
      ...sc,
      scene_id: idx + 1,
      text_segment: cleanText,
      weight,
      start_ms: startMs,
      end_ms: endMs,
      duration_ms: endMs - startMs,
      start_sec: roundToSec(startMs),
      end_sec: roundToSec(endMs),
      sub_beats: timedBeats,
    };
  });

  return {
    ...doc,
    total_scenes: timedScenes.length,
    external_voice_duration_sec:
      externalVoiceDurationMs && externalVoiceDurationMs > 0
        ? roundToSec(externalVoiceDurationMs)
        : null,
    scenes: timedScenes,
  };
}

/**
 * Applies explicit Gemini audio-analyzed timestamps (`start_sec`, `end_sec`, optional sub-beats)
 * onto an existing TSL document so scenes flip strictly with spoken voice boundaries.
 */
export function applyExplicitTimestampsToTsl(
  doc: TslDocument,
  alignments: Array<{
    scene_id: number;
    start_sec: number;
    end_sec: number;
    panel_timings?: Array<{ image_id: string; start_sec: number; end_sec: number }>;
  }>,
  totalAudioDurationMs: number
): TslDocument {
  if (doc.scenes.length === 0) return doc;
  const safeTotalMs = Math.max(1000, Math.round(totalAudioDurationMs));
  const alignMap = new Map(alignments.map((a) => [a.scene_id, a]));

  let cursorMs = 0;
  const updatedScenes: TslScene[] = doc.scenes.map((sc, idx) => {
    const isLast = idx === doc.scenes.length - 1;
    const match = alignMap.get(sc.scene_id);
    const rawStartMs = match
      ? Math.max(cursorMs, Math.round(match.start_sec * 1000))
      : cursorMs;
    const startMs = idx === 0 ? 0 : Math.min(safeTotalMs - 400 * (doc.scenes.length - idx), rawStartMs);
    const fallbackDur = Math.max(400, Math.round((safeTotalMs - startMs) / (doc.scenes.length - idx)));
    const rawEndMs = match ? Math.round(match.end_sec * 1000) : startMs + fallbackDur;
    const endMs = isLast
      ? safeTotalMs
      : Math.max(startMs + 400, Math.min(safeTotalMs - 400 * (doc.scenes.length - idx - 1), rawEndMs));
    cursorMs = endMs;

    let timedBeats: TslSubBeat[];
    if (match?.panel_timings && match.panel_timings.length === sc.sub_beats.length) {
      let beatCursor = startMs;
      timedBeats = sc.sub_beats.map((b, bIdx) => {
        const isLastBeat = bIdx === sc.sub_beats.length - 1;
        const pTiming = match.panel_timings![bIdx];
        const bStart = bIdx === 0 ? startMs : beatCursor;
        const rawBEnd = Math.round((pTiming?.end_sec ?? endMs / 1000) * 1000);
        const bEnd = isLastBeat
          ? endMs
          : Math.max(bStart + 150, Math.min(endMs - 150 * (sc.sub_beats.length - bIdx - 1), rawBEnd));
        beatCursor = bEnd;
        return {
          ...b,
          start_ms: bStart,
          end_ms: bEnd,
          start_sec: roundToSec(bStart),
          end_sec: roundToSec(bEnd),
        };
      });
    } else {
      timedBeats = buildTimedSubBeatsForScene(
        sc.sub_beats,
        sc.image_ids,
        sc.text_segment,
        startMs,
        endMs
      );
    }

    return {
      ...sc,
      start_ms: startMs,
      end_ms: endMs,
      duration_ms: endMs - startMs,
      start_sec: roundToSec(startMs),
      end_sec: roundToSec(endMs),
      sub_beats: timedBeats,
    };
  });

  return {
    ...doc,
    external_voice_duration_sec: roundToSec(safeTotalMs),
    scenes: updatedScenes,
  };
}

/**
 * Resolves which panel (`activeIndex`) in a 4-5 image scene is currently active
 * at `timeMs` ("nói đến đâu ảnh hiện đến đó").
 */
export function resolveActiveSubBeatAtTime(
  subBeats: TslSubBeat[] | undefined,
  fallbackImageIds: string[],
  sceneStartMs: number,
  sceneDurationMs: number,
  timeMs: number
): { activeIndex: number; activeImageId: string; localProgress: number } {
  const count =
    subBeats && subBeats.length > 0 ? subBeats.length : fallbackImageIds.length;
  if (count <= 0) {
    return { activeIndex: 0, activeImageId: '', localProgress: 0 };
  }

  if (subBeats && subBeats.length > 0) {
    for (let i = 0; i < subBeats.length; i++) {
      const beat = subBeats[i];
      if (timeMs < beat.end_ms || i === subBeats.length - 1) {
        const dur = Math.max(1, beat.end_ms - beat.start_ms);
        const localProgress = Math.max(
          0,
          Math.min(1, (timeMs - beat.start_ms) / dur)
        );
        return {
          activeIndex: i,
          activeImageId: beat.image_id,
          localProgress,
        };
      }
    }
  }

  const elapsed = Math.max(0, timeMs - sceneStartMs);
  const progress = Math.max(
    0,
    Math.min(0.9999, elapsed / Math.max(1, sceneDurationMs))
  );
  const scaled = progress * count;
  const activeIndex = Math.min(count - 1, Math.floor(scaled));
  return {
    activeIndex,
    activeImageId: fallbackImageIds[activeIndex] || '',
    localProgress: scaled - activeIndex,
  };
}

export interface PanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes clean comic-grid slots on pure white #FFFFFF background for
 * Kiểu 2 (`spotlight_grid`) across 16:9 (1920x1080), 4:3 (1440x1080), and 21:9 (2560x1080).
 */
export function computeSpotlightGridSlots(
  panelCount: number,
  canvasWidth: number,
  canvasHeight: number
): PanelRect[] {
  const count = Math.max(1, Math.min(5, panelCount));
  const isUltraWide = canvasWidth / Math.max(1, canvasHeight) >= 2.05;
  const padX = Math.round(canvasWidth * 0.036);
  const padTop = Math.round(canvasHeight * 0.044);
  const padBottom = Math.round(canvasHeight * (isUltraWide ? 0.22 : 0.185)); // clean space for caption bar
  const gap = Math.round(Math.min(canvasWidth, canvasHeight) * 0.024);

  const areaW = canvasWidth - padX * 2;
  const areaH = canvasHeight - padTop - padBottom;

  if (count === 1) {
    return [{ x: padX, y: padTop, width: areaW, height: areaH }];
  }

  if (count === 2) {
    const colW = (areaW - gap) / 2;
    return [
      { x: padX, y: padTop, width: colW, height: areaH },
      { x: padX + colW + gap, y: padTop, width: colW, height: areaH },
    ];
  }

  if (count === 3) {
    const colW = (areaW - gap * 2) / 3;
    return [0, 1, 2].map((i) => ({
      x: padX + i * (colW + gap),
      y: padTop,
      width: colW,
      height: areaH,
    }));
  }

  // On 21:9 ultra-wide (2560x1080), laying 4 or 5 panels side-by-side keeps portrait proportions crisp!
  if (isUltraWide) {
    const colW = (areaW - gap * (count - 1)) / count;
    return Array.from({ length: count }, (_, i) => ({
      x: padX + i * (colW + gap),
      y: padTop,
      width: colW,
      height: areaH,
    }));
  }

  if (count === 4) {
    const colW = (areaW - gap) / 2;
    const rowH = (areaH - gap) / 2;
    return [
      { x: padX, y: padTop, width: colW, height: rowH },
      { x: padX + colW + gap, y: padTop, width: colW, height: rowH },
      { x: padX, y: padTop + rowH + gap, width: colW, height: rowH },
      { x: padX + colW + gap, y: padTop + rowH + gap, width: colW, height: rowH },
    ];
  }

  // 5 panels on 16:9 / 4:3: 3 panels on top row, 2 wider panels centered on bottom row
  const topH = (areaH - gap) * 0.52;
  const botH = areaH - gap - topH;
  const topColW = (areaW - gap * 2) / 3;
  const botTotalW = areaW * 0.84;
  const botStartX = padX + (areaW - botTotalW) / 2;
  const botColW = (botTotalW - gap) / 2;

  return [
    { x: padX, y: padTop, width: topColW, height: topH },
    { x: padX + topColW + gap, y: padTop, width: topColW, height: topH },
    { x: padX + 2 * (topColW + gap), y: padTop, width: topColW, height: topH },
    { x: botStartX, y: padTop + topH + gap, width: botColW, height: botH },
    { x: botStartX + botColW + gap, y: padTop + topH + gap, width: botColW, height: botH },
  ];
}

export function buildTslDocument(params: {
  projectName: string;
  aspectRatio: VideoAspectRatio;
  defaultFrameMode: FrameLayoutMode;
  storySummary: string;
  setting?: string;
  climax?: string;
  characters: CharacterProfile[];
  segments: Array<{
    chapter_number?: number;
    chapter_index?: number;
    noi_dung_cau?: string;
    text_segment?: string;
    danh_sach_image_id?: string[];
    image_ids?: string[];
    sub_beats?: Array<{
      image_id: string;
      cue_text: string;
      weight?: number;
      start_sec?: number;
      end_sec?: number;
    }>;
    che_do_khung_hinh?: unknown;
    layout_mode?: unknown;
    mood?: SceneMood;
    trong_so_thoi_gian?: number;
    weight?: number;
    start_sec?: number;
    end_sec?: number;
  }>;
  externalVoiceDurationMs?: number | null;
  speed?: number;
}): TslDocument {
  const {
    projectName,
    aspectRatio,
    defaultFrameMode,
    storySummary,
    setting,
    climax,
    characters,
    segments,
    externalVoiceDurationMs = null,
    speed = 1.0,
  } = params;

  const hasExplicitSeconds = segments.every(
    (s) =>
      typeof s.start_sec === 'number' &&
      typeof s.end_sec === 'number' &&
      s.end_sec > s.start_sec
  );

  const builtScenes: TslScene[] = segments.map((seg, idx) => {
    const cleanText = sanitizeCleanScriptSegment(
      seg.text_segment ?? seg.noi_dung_cau ?? `Phân cảnh ${idx + 1}.`
    );
    const imageIds = [
      ...(seg.image_ids ?? seg.danh_sach_image_id ?? []),
    ];
    const fallbackAlternate: FrameLayoutMode =
      idx % 2 === 0
        ? defaultFrameMode
        : defaultFrameMode === 'vertical_cascade'
          ? 'spotlight_grid'
          : 'vertical_cascade';
    const layoutMode = normalizeLayoutMode(
      seg.layout_mode ?? seg.che_do_khung_hinh,
      fallbackAlternate
    );

    const rawStartMs =
      typeof seg.start_sec === 'number' ? Math.round(seg.start_sec * 1000) : 0;
    const rawEndMs =
      typeof seg.end_sec === 'number' ? Math.round(seg.end_sec * 1000) : 0;

    const beats: TslSubBeat[] =
      seg.sub_beats && seg.sub_beats.length > 0
        ? seg.sub_beats.map((b) => {
            const cleanCue = sanitizeCleanScriptSegment(b.cue_text || cleanText);
            const bStartMs =
              typeof b.start_sec === 'number' ? Math.round(b.start_sec * 1000) : 0;
            const bEndMs =
              typeof b.end_sec === 'number' ? Math.round(b.end_sec * 1000) : 0;
            return {
              image_id: b.image_id,
              cue_text: cleanCue,
              weight: b.weight ?? Math.max(1, cleanCue.length),
              start_ms: bStartMs,
              end_ms: bEndMs,
              start_sec: roundToSec(bStartMs),
              end_sec: roundToSec(bEndMs),
            };
          })
        : imageIds.map((id) => ({
            image_id: id,
            cue_text: cleanText,
            weight: Math.max(
              1,
              Math.round(cleanText.length / Math.max(1, imageIds.length))
            ),
            start_ms: 0,
            end_ms: 0,
            start_sec: 0,
            end_sec: 0,
          }));

    return {
      scene_id: idx + 1,
      chapter_index: Number(seg.chapter_index ?? seg.chapter_number ?? 1),
      text_segment: cleanText,
      image_ids: imageIds,
      layout_mode: layoutMode,
      aspect_ratio: aspectRatio,
      start_sec: roundToSec(rawStartMs),
      end_sec: roundToSec(rawEndMs),
      weight:
        seg.weight ??
        seg.trong_so_thoi_gian ??
        computeTimeWeightFromText(cleanText),
      start_ms: rawStartMs,
      end_ms: rawEndMs,
      duration_ms: Math.max(0, rawEndMs - rawStartMs),
      sub_beats: beats,
      mood: seg.mood ?? SceneMood.TENSE,
    };
  });

  const baseDoc: TslDocument = {
    version: '3.0',
    project_name: projectName,
    background_color: TSL_BACKGROUND_COLOR,
    aspect_ratio: aspectRatio,
    default_layout_mode: defaultFrameMode,
    story_summary: storySummary.trim(),
    setting: setting?.trim(),
    climax: climax?.trim(),
    characters,
    total_scenes: builtScenes.length,
    external_voice_duration_sec:
      externalVoiceDurationMs && externalVoiceDurationMs > 0
        ? roundToSec(externalVoiceDurationMs)
        : null,
    scenes: builtScenes,
  };

  if (hasExplicitSeconds && !externalVoiceDurationMs) {
    return {
      ...baseDoc,
      scenes: builtScenes.map((sc) => ({
        ...sc,
        sub_beats: buildTimedSubBeatsForScene(
          sc.sub_beats,
          sc.image_ids,
          sc.text_segment,
          sc.start_ms,
          sc.end_ms
        ),
      })),
    };
  }

  return allocateTslTimings(baseDoc, externalVoiceDurationMs, speed);
}

export function tslDocumentToRecapScenes(
  doc: TslDocument,
  approvedImages: MangaImage[],
  chapters: ChapterInput[]
): RecapScene[] {
  const imgMap = new Map(approvedImages.map((img) => [img.id, img]));
  const chMap = new Map(chapters.map((ch) => [ch.chapterNumber, ch]));

  return doc.scenes.map((sc, idx) => {
    const primaryImgId = sc.image_ids[0] || approvedImages[0]?.id || '';
    const primaryImg = imgMap.get(primaryImgId);
    const chInfo = chMap.get(sc.chapter_index);
    const mood = sc.mood ?? SceneMood.TENSE;
    const motionPreset: MotionPreset = primaryImg
      ? selectMotionPreset(primaryImg.width, primaryImg.height, mood, idx)
      : MotionPreset.KEN_BURNS_IN;

    return {
      id: `scene-tsl-${sc.scene_id}`,
      scene_id: sc.scene_id,
      image_id: primaryImgId,
      image_ids: [...sc.image_ids],
      chapterId: primaryImg?.chapterId || chInfo?.id || `ch-${sc.chapter_index}`,
      chapterNumber: sc.chapter_index,
      chapterTitle:
        primaryImg?.chapterTitle || chInfo?.title || `Chương ${sc.chapter_index}`,
      order: idx,
      narration_text: sc.text_segment,
      detected_languages: ['Tiếng Việt'],
      mood,
      motionPreset,
      frameMode: sc.layout_mode,
      aspectRatio: sc.aspect_ratio,
      subBeats: sc.sub_beats,
      weight: sc.weight,
      audioDurationMs: sc.duration_ms,
      durationMs: sc.duration_ms,
      startMs: sc.start_ms,
      endMs: sc.end_ms,
    };
  });
}

/**
 * Parses and validates `.tsl` JSON files, supporting both v3 (`scenes`, `scene_id`,
 * `chapter_index`, `text_segment`, `image_ids`, `layout_mode`, `aspect_ratio`, `start_sec`, `end_sec`)
 * and legacy v2 (`segments`).
 */
export function parseAndValidateTslJson(rawJson: string): TslDocument {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('File .tsl không phải JSON hợp lệ.');
  }

  const rawList = Array.isArray(parsed.scenes)
    ? parsed.scenes
    : Array.isArray(parsed.segments)
      ? parsed.segments
      : null;

  if (!rawList || rawList.length === 0) {
    throw new Error(
      'File .tsl chưa có danh sách cảnh (scenes). Vui lòng kiểm tra lại định dạng.'
    );
  }

  const aspectRatio = normalizeAspectRatio(
    parsed.aspect_ratio ?? parsed.ty_le_khung_hinh,
    '16:9'
  );
  const defaultFrameMode = normalizeLayoutMode(
    parsed.default_layout_mode ?? parsed.che_do_khung_hinh_mac_dinh,
    'spotlight_grid'
  );

  const extSec =
    typeof parsed.external_voice_duration_sec === 'number'
      ? parsed.external_voice_duration_sec * 1000
      : typeof parsed.external_voice_duration_ms === 'number'
        ? parsed.external_voice_duration_ms
        : null;

  return buildTslDocument({
    projectName:
      typeof parsed.project_name === 'string' && parsed.project_name.trim()
        ? parsed.project_name
        : 'Manga Recap Project',
    aspectRatio,
    defaultFrameMode,
    storySummary:
      typeof parsed.story_summary === 'string' ? parsed.story_summary : '',
    setting: typeof parsed.setting === 'string' ? parsed.setting : undefined,
    climax: typeof parsed.climax === 'string' ? parsed.climax : undefined,
    characters: Array.isArray(parsed.characters)
      ? (parsed.characters as CharacterProfile[])
      : [],
    segments: rawList.map((rawItem, idx) => {
      const s = (rawItem || {}) as Record<string, unknown>;
      return {
        chapter_index: Number(s.chapter_index ?? s.chapter_number ?? 1) || 1,
        text_segment: String(
          s.text_segment ?? s.noi_dung_cau ?? `Phân cảnh ${idx + 1}.`
        ),
        image_ids: Array.isArray(s.image_ids)
          ? (s.image_ids as string[])
          : Array.isArray(s.danh_sach_image_id)
            ? (s.danh_sach_image_id as string[])
            : [],
        sub_beats: Array.isArray(s.sub_beats)
          ? (s.sub_beats as Array<{
              image_id: string;
              cue_text: string;
              weight?: number;
              start_sec?: number;
              end_sec?: number;
            }>)
          : undefined,
        layout_mode: normalizeLayoutMode(
          s.layout_mode ?? s.che_do_khung_hinh,
          defaultFrameMode
        ),
        mood: s.mood as SceneMood | undefined,
        weight:
          typeof s.weight === 'number' && s.weight > 0
            ? s.weight
            : typeof s.trong_so_thoi_gian === 'number' && s.trong_so_thoi_gian > 0
              ? s.trong_so_thoi_gian
              : undefined,
        start_sec: typeof s.start_sec === 'number' ? s.start_sec : undefined,
        end_sec: typeof s.end_sec === 'number' ? s.end_sec : undefined,
      };
    }),
    externalVoiceDurationMs: extSec,
  });
}
