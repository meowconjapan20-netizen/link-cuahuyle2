import {
  ChapterInput,
  HardwareEncoderType,
  MangaImage,
  MotionPreset,
  PerformanceMode,
  RecapScene,
  SceneMood,
} from '../types/manga';

export const MIN_MANGA_DIMENSION_PX = 300;
export const MAX_RAM_IMAGE_WINDOW = 3;
export const MAX_CONCURRENT_TASKS = 2;
export const THERMAL_REST_DELAY_MS = 200;
export const CROSSFADE_OVERLAP_MS = 450;

/**
 * Converts a Vietnamese manga/project title into a valid, safe Windows 11 folder name
 * (no diacritics, no invalid characters \ / : * ? " < > |, clean hyphen separation).
 */
export function slugifyWindowsFolderName(rawName: string): string {
  const normalized = rawName
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/[^a-zA-Z0-9\s_-]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');

  return normalized || 'Du-An-Recap-Moi';
}

/**
 * Joins a root directory path and folder slug cleanly (supporting Windows backslashes and POSIX slashes).
 */
export function joinProjectPath(rootPath: string, folderSlug: string): string {
  const cleanRoot = rootPath.trim().replace(/[\\/]+$/, '');
  if (!cleanRoot) return folderSlug;
  const sep = cleanRoot.includes('\\') || /^[A-Za-z]:/.test(cleanRoot) ? '\\' : '/';
  return `${cleanRoot}${sep}${folderSlug}`;
}

/**
 * Formats a safe, deterministic chapter subfolder name inside `<project>/images/`,
 * e.g., chapter 1 -> `Chuong-1`, chapter 12.5 -> `Chuong-12.5`.
 */
export function formatChapterFolderName(chapterNumber: number): string {
  const safeNum = Number.isFinite(chapterNumber) && chapterNumber > 0 ? chapterNumber : 1;
  const numStr = Number.isInteger(safeNum) ? String(safeNum) : String(safeNum).replace(/[^0-9.]/g, '');
  return `Chuong-${numStr || '1'}`;
}

/**
 * Formats a safe, zero-padded page image filename (`trang_001.jpg`).
 */
export function formatPageFileName(
  pageIndexZeroBased: number,
  ext: 'jpg' | 'png' | 'webp' = 'jpg'
): string {
  const safeIdx = Math.max(0, Math.floor(pageIndexZeroBased)) + 1;
  return `trang_${String(safeIdx).padStart(3, '0')}.${ext}`;
}

/**
 * Returns the relative path inside a project directory: `images/Chuong-1/trang_001.jpg`.
 */
export function resolveProjectRelativeImagePath(
  chapterNumber: number,
  pageIndexZeroBased: number,
  ext: 'jpg' | 'png' | 'webp' = 'jpg'
): string {
  return `images/${formatChapterFolderName(chapterNumber)}/${formatPageFileName(pageIndexZeroBased, ext)}`;
}

export function detectImageExtension(urlOrContentType: string): 'jpg' | 'png' | 'webp' {
  const lower = (urlOrContentType || '').toLowerCase();
  if (lower.includes('image/png') || /\.png(?:$|[?#])/.test(lower)) return 'png';
  if (lower.includes('image/webp') || /\.webp(?:$|[?#])/.test(lower)) return 'webp';
  return 'jpg';
}

/**
 * Extracts a numeric chapter index from a manga URL or label.
 */
export function extractChapterNumber(
  urlOrTitle: string,
  fallbackNumber = 1
): number {
  const cleaned = urlOrTitle
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd');
  if (!cleaned) return fallbackNumber;

  const patterns = [
    /(?:chapter|chuong|chap|ch|tap|ep)[-_/\s:.]*(\d+(?:\.\d+)?)/i,
    /[-_/]c(\d+(?:\.\d+)?)(?:$|[/?#.-])/i,
    /(\d+(?:\.\d+)?)(?:$|[/?#])/,
  ];

  for (const pattern of patterns) {
    const match = cleaned.match(pattern);
    if (match && match[1]) {
      const parsed = Number.parseFloat(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }

  return fallbackNumber;
}

/**
 * Sorts chapters in natural story progression order by chapterNumber,
 * then normalizes their `order` index sequentially (0, 1, 2...).
 */
export function sortChaptersByNumber(chapters: ChapterInput[]): ChapterInput[] {
  return [...chapters]
    .sort((a, b) => {
      if (a.chapterNumber !== b.chapterNumber) {
        return a.chapterNumber - b.chapterNumber;
      }
      return a.order - b.order;
    })
    .map((ch, index) => ({
      ...ch,
      order: index,
    }));
}

/**
 * Heuristic check to filter out site icons, tiny thumbnails, avatars,
 * tracking pixels, placeholders (manwa.vn placeholder.png), and web logos (< 300x300px).
 */
export function isLikelyMangaPanel(meta: {
  src: string;
  alt?: string;
  width?: number;
  height?: number;
}): boolean {
  const srcLower = (meta.src || '').toLowerCase();
  const altLower = (meta.alt || '').toLowerCase();

  if (!srcLower || srcLower.startsWith('data:image/svg+xml')) {
    return false;
  }

  const blockedKeywords = [
    'placeholder',
    'loading.gif',
    'blank.gif',
    'spinner',
    'lazy-load',
    'avatar',
    'favicon',
    'logo',
    'emoji',
    'sticker',
    'icon',
    'badge',
    'button',
    'adsense',
    'doubleclick',
    'pixel',
    'comment-img',
    'user-pic',
  ];

  if (
    blockedKeywords.some(
      (kw) => srcLower.includes(kw) || altLower.includes(kw)
    )
  ) {
    return false;
  }

  if (
    typeof meta.width === 'number' &&
    meta.width > 0 &&
    meta.width < MIN_MANGA_DIMENSION_PX
  ) {
    return false;
  }

  if (
    typeof meta.height === 'number' &&
    meta.height > 0 &&
    meta.height < MIN_MANGA_DIMENSION_PX
  ) {
    return false;
  }

  return true;
}

/**
 * Determines whether Layer 1 static HTML parsing must escalate to Layer 2
 * Headless Chromium Auto-Scroll (e.g., manwa.vn dynamic mw-reader, placeholder images,
 * Cloudflare/JS challenge, or 0 valid manga panels extracted).
 */
export function shouldFallbackToHeadlessBrowser(
  html: string,
  layer1ValidPanelCount: number
): boolean {
  if (layer1ValidPanelCount === 0) return true;

  const lower = html.toLowerCase();
  const dynamicSignals = [
    'mw-reader',
    'data-mw-img-fallback',
    'themes/desktop/images/placeholder',
    'cf-browser-verification',
    'just a moment...',
    'checking your browser',
    '__cf_chl_',
    'mangaplus',
    '<canvas',
  ];

  return dynamicSignals.some((sig) => lower.includes(sig));
}

/**
 * Detects likely end-of-chapter credit banners, scanlation group promos,
 * or gambling/sponsor ads so the curation UI can warn the user while still
 * allowing manual checkbox control.
 */
export function detectSuspectedAdOrCredit(meta: {
  src: string;
  alt?: string;
  width?: number;
  height?: number;
}): { isSuspectedAd: boolean; reason?: string } {
  const combined = `${meta.src} ${meta.alt ?? ''}`.toLowerCase();
  const adHints = [
    'credit',
    'scanlation',
    'banner',
    'promo',
    'nhacai',
    'bet',
    'casino',
    'vip-group',
    'sponsor',
    'donate',
    'tuyen-dung',
  ];

  const matchedHint = adHints.find((hint) => combined.includes(hint));
  if (matchedHint) {
    return {
      isSuspectedAd: true,
      reason: `Nghi vấn banner/credit (${matchedHint})`,
    };
  }

  if (
    meta.width &&
    meta.height &&
    meta.width >= 600 &&
    meta.height < 220
  ) {
    return {
      isSuspectedAd: true,
      reason: 'Tỉ lệ dải ngang giống banner quảng cáo',
    };
  }

  return { isSuspectedAd: false };
}

/**
 * Strict Curation Gate:
 * Unchecked images (`checked === false`) are NEVER sent to AI analysis
 * and NEVER included in the video timeline.
 */
export function filterApprovedImages(images: MangaImage[]): MangaImage[] {
  return images.filter((img) => img.checked === true);
}

/**
 * Chooses a non-static dynamic camera motion preset based on image geometry
 * and narrative mood. Guarantees NO static frames.
 */
export function selectMotionPreset(
  width: number,
  height: number,
  mood: SceneMood,
  sceneIndex: number
): MotionPreset {
  const safeWidth = Math.max(width, 1);
  const safeHeight = Math.max(height, 1);
  const aspect = safeHeight / safeWidth;

  if (aspect >= 1.32) {
    return MotionPreset.VERTICAL_PAN_ZOOM;
  }

  if (mood === SceneMood.ACTION_CLIMAX) {
    return MotionPreset.IMPACT_ZOOM_SHAKE;
  }

  const cycle: MotionPreset[] = [
    MotionPreset.KEN_BURNS_IN,
    MotionPreset.PAN_LTR,
    MotionPreset.KEN_BURNS_OUT,
    MotionPreset.PAN_RTL,
  ];
  return cycle[sceneIndex % cycle.length];
}

export function estimateVietnameseSpeechDurationMs(
  text: string,
  speed = 1.0
): number {
  const clean = text.trim();
  if (!clean) return 2400;
  const safeSpeed = Math.max(0.7, Math.min(1.6, speed));
  const baseMs = (clean.length / 14.5) * 1000 + 600;
  return Math.max(2200, Math.round(baseMs / safeSpeed));
}

export function validateSceneMapping(
  rawScenes: Array<{
    image_id: string;
    narration_text: string;
    mood?: SceneMood;
    detected_languages?: string[];
  }>,
  approvedImages: MangaImage[],
  speed = 1.0
): RecapScene[] {
  const approvedMap = new Map<string, MangaImage>();
  for (const img of approvedImages) {
    approvedMap.set(img.id, img);
  }

  const seenIds = new Set<string>();
  const validScenes: RecapScene[] = [];

  for (const raw of rawScenes) {
    const img = approvedMap.get(raw.image_id);
    if (!img || seenIds.has(img.id)) {
      continue;
    }
    seenIds.add(img.id);

    const mood = raw.mood ?? SceneMood.CALM;
    const narration =
      (raw.narration_text || '').trim() ||
      `Diễn biến tiếp theo tại trang ${img.pageIndex + 1} của ${img.chapterTitle}.`;
    const estimatedMs = estimateVietnameseSpeechDurationMs(narration, speed);
    const motionPreset = selectMotionPreset(
      img.width,
      img.height,
      mood,
      validScenes.length
    );

    validScenes.push({
      id: `scene-${img.id}`,
      scene_id: validScenes.length + 1,
      image_id: img.id,
      image_ids: [img.id],
      chapterId: img.chapterId,
      chapterNumber: img.chapterNumber,
      chapterTitle: img.chapterTitle,
      order: validScenes.length,
      narration_text: narration,
      detected_languages: raw.detected_languages?.length
        ? raw.detected_languages
        : ['Tiếng Việt'],
      mood,
      motionPreset,
      frameMode: 'spotlight_grid',
      aspectRatio: '16:9',
      subBeats: [
        {
          image_id: img.id,
          cue_text: narration,
          weight: Math.max(1, narration.length),
          start_sec: 0,
          end_sec: Math.round((estimatedMs / 1000) * 1000) / 1000,
          start_ms: 0,
          end_ms: estimatedMs,
        },
      ],
      weight: Math.max(1, narration.length),
      audioDurationMs: estimatedMs,
      durationMs: estimatedMs,
      startMs: 0,
      endMs: estimatedMs,
    });
  }

  for (const img of approvedImages) {
    if (!seenIds.has(img.id)) {
      const fallbackText = `Khung tranh số ${img.pageIndex + 1} trong ${img.chapterTitle} tiếp tục đẩy mạch truyện lên cao trào mới.`;
      const estimatedMs = estimateVietnameseSpeechDurationMs(fallbackText, speed);
      validScenes.push({
        id: `scene-${img.id}`,
        scene_id: validScenes.length + 1,
        image_id: img.id,
        image_ids: [img.id],
        chapterId: img.chapterId,
        chapterNumber: img.chapterNumber,
        chapterTitle: img.chapterTitle,
        order: validScenes.length,
        narration_text: fallbackText,
        detected_languages: ['Hình ảnh'],
        mood: SceneMood.TENSE,
        motionPreset: selectMotionPreset(
          img.width,
          img.height,
          SceneMood.TENSE,
          validScenes.length
        ),
        frameMode: 'spotlight_grid',
        aspectRatio: '16:9',
        subBeats: [
          {
            image_id: img.id,
            cue_text: fallbackText,
            weight: Math.max(1, fallbackText.length),
            start_sec: 0,
            end_sec: Math.round((estimatedMs / 1000) * 1000) / 1000,
            start_ms: 0,
            end_ms: estimatedMs,
          },
        ],
        weight: Math.max(1, fallbackText.length),
        audioDurationMs: estimatedMs,
        durationMs: estimatedMs,
        startMs: 0,
        endMs: estimatedMs,
      });
    }
  }

  const orderMap = new Map<string, number>();
  approvedImages.forEach((img, idx) => orderMap.set(img.id, idx));

  const sorted = validScenes.sort(
    (a, b) => (orderMap.get(a.image_id) ?? 0) - (orderMap.get(b.image_id) ?? 0)
  );

  return syncSceneTimings(sorted).scenes;
}

export function syncSceneTimings(scenes: RecapScene[]): {
  scenes: RecapScene[];
  totalDurationMs: number;
} {
  let cursorMs = 0;
  const synced = scenes.map((scene, index) => {
    const exactDuration = Math.max(1200, Math.round(scene.audioDurationMs));
    const startMs = cursorMs;
    const endMs = startMs + exactDuration;
    cursorMs = endMs;

    return {
      ...scene,
      order: index,
      durationMs: exactDuration,
      startMs,
      endMs,
    };
  });

  return {
    scenes: synced,
    totalDurationMs: cursorMs,
  };
}

export class ChunkedImageCache<T> {
  private readonly maxCapacity: number;
  private readonly store = new Map<string, T>();
  private readonly onEvict?: (key: string, value: T) => void;

  constructor(
    maxCapacity = MAX_RAM_IMAGE_WINDOW,
    onEvict?: (key: string, value: T) => void
  ) {
    this.maxCapacity = Math.max(1, maxCapacity);
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.store.size;
  }

  has(key: string): boolean {
    return this.store.has(key);
  }

  get(key: string): T | undefined {
    const val = this.store.get(key);
    if (val !== undefined) {
      this.store.delete(key);
      this.store.set(key, val);
    }
    return val;
  }

  set(key: string, value: T): void {
    if (this.store.has(key)) {
      const existing = this.store.get(key)!;
      if (existing !== value && this.onEvict) {
        this.onEvict(key, existing);
      }
      this.store.delete(key);
    }
    this.store.set(key, value);

    while (this.store.size > this.maxCapacity) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestVal = this.store.get(oldestKey)!;
      this.store.delete(oldestKey);
      if (this.onEvict) {
        this.onEvict(oldestKey, oldestVal);
      }
    }
  }

  clear(): void {
    for (const [key, value] of this.store.entries()) {
      if (this.onEvict) {
        this.onEvict(key, value);
      }
    }
    this.store.clear();
  }

  keys(): string[] {
    return Array.from(this.store.keys());
  }
}

/**
 * Returns RAM window & thermal pause limits tuned for the selected PerformanceMode.
 */
export function getPerformanceGuardrailConfig(mode: PerformanceMode): {
  maxCachedImages: number;
  thermalRestMs: number;
  videoBitsPerSecond: number;
} {
  switch (mode) {
    case PerformanceMode.SAFE_LOW_VRAM:
      return {
        maxCachedImages: 2,
        thermalRestMs: 250,
        videoBitsPerSecond: 6_000_000,
      };
    case PerformanceMode.MAX_BOOST:
      return {
        maxCachedImages: 3,
        thermalRestMs: 150,
        videoBitsPerSecond: 10_000_000,
      };
    case PerformanceMode.AUTO:
    default:
      return {
        maxCachedImages: 3,
        thermalRestMs: 200,
        videoBitsPerSecond: 8_000_000,
      };
  }
}

/**
 * Builds FFmpeg encoding arguments automatically tailored to the detected GPU
 * (NVIDIA RTX 3050+, AMD Radeon AMF, Intel Arc/Iris QSV, or CPU libx264 fallback)
 * and selected PerformanceMode.
 */
export function buildHardwareFfmpegArgs(
  encoder: HardwareEncoderType,
  mode: PerformanceMode = PerformanceMode.AUTO,
  outputPath = 'manga-recap-1080p.mp4'
): string[] {
  let codecArgs: string[];

  switch (encoder) {
    case HardwareEncoderType.NVENC:
      if (mode === PerformanceMode.SAFE_LOW_VRAM) {
        codecArgs = [
          '-c:v', 'h264_nvenc',
          '-preset', 'p3',
          '-cq', '24',
          '-maxrate', '6M',
          '-bufsize', '8M',
          '-rc-lookahead', '8',
        ];
      } else if (mode === PerformanceMode.MAX_BOOST) {
        codecArgs = [
          '-c:v', 'h264_nvenc',
          '-preset', 'p5',
          '-cq', '21',
          '-maxrate', '12M',
          '-bufsize', '16M',
          '-rc-lookahead', '24',
        ];
      } else {
        // Balanced RTX 3050 / 3060 / 3070 / 40-series safe default (45-65% load, zero VRAM overflow)
        codecArgs = [
          '-c:v', 'h264_nvenc',
          '-preset', 'p4',
          '-cq', '23',
          '-maxrate', '8M',
          '-bufsize', '12M',
          '-rc-lookahead', '16',
        ];
      }
      break;

    case HardwareEncoderType.AMF:
      codecArgs = [
        '-c:v', 'h264_amf',
        '-quality', mode === PerformanceMode.MAX_BOOST ? 'quality' : 'balanced',
        '-rc', 'cqp',
        '-qp_i', '23',
        '-qp_p', '23',
        '-maxrate', mode === PerformanceMode.SAFE_LOW_VRAM ? '6M' : '8M',
        '-bufsize', '12M',
      ];
      break;

    case HardwareEncoderType.QSV:
      codecArgs = [
        '-c:v', 'h264_qsv',
        '-preset', mode === PerformanceMode.MAX_BOOST ? 'slower' : 'medium',
        '-global_quality', '23',
        '-maxrate', mode === PerformanceMode.SAFE_LOW_VRAM ? '6M' : '8M',
        '-bufsize', '12M',
      ];
      break;

    case HardwareEncoderType.CPU_X264:
    default:
      codecArgs = [
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '23',
        '-threads', '4',
      ];
      break;
  }

  return [
    ...codecArgs,
    '-r', '30',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    outputPath,
  ];
}

export function formatDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((ms % 1000) / 100);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
}
