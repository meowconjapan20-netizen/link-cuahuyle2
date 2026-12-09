import { GenerateContentResponse, GoogleGenAI, Type } from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';
import {
  ChapterInput,
  CharacterProfile,
  FrameLayoutMode,
  MangaImage,
  SceneMood,
  TslDocument,
  VideoAspectRatio,
} from '../src/types/manga.ts';
import {
  applyExplicitTimestampsToTsl,
  batchImagesForDeepAnalysis,
  buildCleanScriptText,
  buildTslDocument,
  groupImagesForTslScenes,
  normalizeAspectRatio,
  normalizeLayoutMode,
  sanitizeCleanScriptSegment,
} from '../src/utils/tslPipeline.ts';
import {
  resolveProjectDiskDir,
  resolveSafeProjectImageFile,
} from './projectPaths.ts';
import {
  assertSafePublicUrl,
  detectImageFormatFromBuffer,
  getDomainSessionHeaders,
} from './scraper.ts';
import { getEffectiveGeminiApiKey } from './settingsStore.ts';

export const GEMINI_MODEL_CHAIN = [
  'gemini-2.5-flash',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;

const RETRY_DELAYS_MS = [3000, 4500, 6200, 8000] as const; // max 4 retries, 3-8s exponential backoff

function getAiClient(): GoogleGenAI {
  const apiKey = getEffectiveGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'Chưa có GEMINI_API_KEY. Hãy bấm "Cài đặt" ngay trên giao diện ứng dụng để nhập và lưu API Key (tự động lưu vào settings.json).'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('overloaded') ||
    lower.includes('try again') ||
    lower.includes('timeout') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed')
  );
}

function isModelNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  return lower.includes('404') || lower.includes('not_found') || lower.includes('not found');
}

/**
 * Executes a Gemini generateContent request with up to 4 exponential-backoff retries (3s -> 8s)
 * on 503 UNAVAILABLE / 429 errors, plus automatic fallback across GEMINI_MODEL_CHAIN.
 */
export async function generateContentWithRetry(
  ai: GoogleGenAI,
  buildParams: (model: string) => Parameters<GoogleGenAI['models']['generateContent']>[0],
  options?: {
    models?: readonly string[];
    retryDelaysMs?: readonly number[];
    sleepFn?: (ms: number) => Promise<void>;
  }
): Promise<GenerateContentResponse> {
  const models = options?.models ?? GEMINI_MODEL_CHAIN;
  const delays = options?.retryDelaysMs ?? RETRY_DELAYS_MS;
  const sleep =
    options?.sleepFn ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let lastError: unknown;

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx];
    const maxAttempts = delays.length + 1; // 1 initial + up to 4 retries

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await ai.models.generateContent(buildParams(model));
      } catch (err) {
        lastError = err;
        const canFallbackNextModel = mIdx < models.length - 1;

        if (isModelNotFoundError(err) && canFallbackNextModel) {
          break;
        }

        if (!isTransientGeminiError(err)) {
          throw err;
        }

        if (attempt < delays.length) {
          await sleep(delays[attempt]);
          continue;
        }

        if (canFallbackNextModel) {
          break;
        }
      }
    }
  }

  const errMsg =
    lastError instanceof Error ? lastError.message : 'Máy chủ Gemini đang bận (503).';
  throw new Error(
    `Đã tự động thử lại nhiều lần và chuyển model dự phòng nhưng Gemini vẫn phản hồi lỗi: ${errMsg}`
  );
}

export async function loadApprovedImageBuffer(
  img: MangaImage,
  appRoot: string,
  projectDir?: string
): Promise<{ buffer: Buffer; mimeType: string; ext: 'jpg' | 'png' | 'webp' }> {
  // 1. Local demo asset (/src/assets/images/...)
  if (img.originalUrl.startsWith('/src/assets/')) {
    const cleanRel = img.originalUrl.replace(/^\/+/, '');
    const absPath = path.resolve(appRoot, cleanRel);
    const rootAssets = path.resolve(appRoot, 'src/assets');
    if (!absPath.startsWith(rootAssets) || !fs.existsSync(absPath)) {
      throw new Error(`Không tìm thấy ảnh cục bộ: ${img.originalUrl}`);
    }
    const buf = fs.readFileSync(absPath);
    const extRaw = path.extname(absPath).toLowerCase();
    const ext = extRaw === '.png' ? 'png' : extRaw === '.webp' ? 'webp' : 'jpg';
    const mimeType =
      ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    return { buffer: buf, mimeType, ext };
  }

  // 2. Local downloaded chapter image inside `<projectDir>/images/Chuong-X/trang_001.jpg`
  if (projectDir && img.localRelativePath) {
    const safeDiskFile = resolveSafeProjectImageFile(
      projectDir,
      img.localRelativePath
    );
    if (safeDiskFile && fs.existsSync(safeDiskFile)) {
      const buf = fs.readFileSync(safeDiskFile);
      const detected = detectImageFormatFromBuffer(buf);
      const extRaw = path.extname(safeDiskFile).toLowerCase();
      const ext =
        detected === 'png' || extRaw === '.png'
          ? 'png'
          : detected === 'webp' || extRaw === '.webp'
            ? 'webp'
            : 'jpg';
      const mimeType =
        ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      return { buffer: buf, mimeType, ext };
    }
  }

  // 3. Fallback: Remote scraped image URL
  const safeUrl = assertSafePublicUrl(img.originalUrl);
  const sessionHeaders = getDomainSessionHeaders(safeUrl.origin);
  const headers: Record<string, string> = {
    'User-Agent': sessionHeaders.userAgent,
    Referer: sessionHeaders.referer || safeUrl.origin + '/',
  };
  if (sessionHeaders.cookieHeader) {
    headers.Cookie = sessionHeaders.cookieHeader;
  }

  const res = await fetch(safeUrl.toString(), { headers });
  if (!res.ok) {
    throw new Error(`Không thể tải ảnh ${img.id} (HTTP ${res.status})`);
  }
  const arrBuf = await res.arrayBuffer();
  const buf = Buffer.from(arrBuf);
  const contentType = res.headers.get('content-type') || 'image/jpeg';
  const cleanMime = contentType.split(';')[0].trim();
  const mimeType = cleanMime.startsWith('image/') ? cleanMime : 'image/jpeg';
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
  return { buffer: buf, mimeType, ext };
}

async function loadApprovedImageInlineData(
  img: MangaImage,
  appRoot: string,
  projectDir?: string
): Promise<{ mimeType: string; data: string }> {
  const { buffer, mimeType } = await loadApprovedImageBuffer(
    img,
    appRoot,
    projectDir
  );
  return { mimeType, data: buffer.toString('base64') };
}

export interface PanelTranslationNote {
  image_id: string;
  dialogue_vi: string;
  action_vi: string;
}

export interface StoryDeepBible {
  storySummary: string;
  setting: string;
  climax: string;
  characters: CharacterProfile[];
  panelNotesMap: Map<string, PanelTranslationNote>;
}

/**
 * Tầng 1: Đọc sâu & Lập hồ sơ truyện theo từng batch 8-10 ảnh.
 * Giữ thứ tự chương liên tục, dịch toàn bộ thoại sang tiếng Việt mượt mà,
 * trích xuất nhân vật (ngoại hình, quan hệ, vai trò, cách xưng hô nhất quán), bối cảnh và cao trào.
 */
async function analyzeStoryTier1DeepPass(params: {
  ai: GoogleGenAI;
  chapters: ChapterInput[];
  approvedImages: MangaImage[];
  projectRoot: string;
  projectDir?: string;
}): Promise<StoryDeepBible> {
  const { ai, chapters, approvedImages, projectRoot, projectDir } = params;
  const batches = batchImagesForDeepAnalysis(approvedImages, 9);
  const chapterOverview = chapters
    .map((c) => `- Chương ${c.chapterNumber}: ${c.title}`)
    .join('\n');

  let rollingSummary = '';
  let settingText = '';
  let climaxText = '';
  const characterMap = new Map<string, CharacterProfile>();
  const panelNotesMap = new Map<string, PanelTranslationNote>();

  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    const batch = batches[bIdx];
    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];

    const existingChars = Array.from(characterMap.values())
      .map(
        (c) =>
          `${c.name} (${c.role}${c.appearance ? `, nhận diện: ${c.appearance}` : ''}${c.relationships ? `, quan hệ: ${c.relationships}` : ''} — xưng hô: ${c.pronouns})`
      )
      .join('\n');

    parts.push({
      text: [
        `Bạn là chuyên gia phân tích TẦNG 1 (Đọc sâu & Lập hồ sơ truyện) cho bộ Manga/Manhwa. Đây là batch ${bIdx + 1}/${batches.length} (${batch.length} ảnh).`,
        `DANH SÁCH CHƯƠNG THEO THỨ TỰ LIÊN TỤC:\n${chapterOverview}`,
        rollingSummary
          ? `MẠCH TRUYỆN TÍCH LŨY TỪ ĐẦU ĐẾN TRƯỚC BATCH NÀY:\n${rollingSummary}`
          : 'ĐÂY LÀ BATCH MỞ ĐẦU CÂU CHUYỆN.',
        existingChars
          ? `HỒ SƠ NHÂN VẬT ĐÃ NHẬN DIỆN (GIỮ TÊN & XƯNG HÔ NHẤT QUÁN):\n${existingChars}`
          : '',
        'NHIỆM VỤ TẦNG 1:\n1. Đọc kỹ từng khung tranh theo đúng thứ tự, dịch toàn bộ lời thoại & chữ tượng thanh gốc (Nhật/Hàn/Trung/Anh) sang tiếng Việt mượt mà.\n2. Cập nhật tóm tắt mạch truyện đầu-giữa-cuối, bối cảnh, các điểm cao trào.\n3. Trích xuất đầy đủ nhân vật xuất hiện: tên, đặc điểm nhận diện, quan hệ với nhân vật khác, vai trò và cách xưng hô tiếng Việt nhất quán.\n4. Ghi chú ngắn action_vi và dialogue_vi cho từng image_id trong batch.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    });

    for (const img of batch) {
      const inline = await loadApprovedImageInlineData(img, projectRoot, projectDir);
      parts.push({
        text: `[TRANG] image_id="${img.id}" | Chương ${img.chapterNumber} | Trang ${img.pageIndex + 1}`,
      });
      parts.push({ inlineData: inline });
    }

    const res = await generateContentWithRetry(ai, (model) => ({
      model,
      contents: { parts },
      config: {
        systemInstruction:
          'Phân tích sâu cốt truyện liên tục đầu-giữa-cuối theo batch 8-10 ảnh, trích xuất nhân vật (đặc điểm nhận diện, quan hệ, xưng hô nhất quán) và dịch toàn bộ thoại sang tiếng Việt mượt mà.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            story_summary: {
              type: Type.STRING,
              description: 'Tóm tắt mạch truyện liền mạch từ đầu tới hết batch này.',
            },
            setting: {
              type: Type.STRING,
              description: 'Bối cảnh không gian/thời gian hiện tại của câu chuyện.',
            },
            climax: {
              type: Type.STRING,
              description: 'Các điểm nhấn hoặc cao trào chính đã xuất hiện.',
            },
            characters: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  appearance: { type: Type.STRING },
                  relationships: { type: Type.STRING },
                  role: { type: Type.STRING },
                  pronouns: { type: Type.STRING },
                },
                required: ['name', 'role', 'pronouns'],
              },
            },
            panel_notes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  image_id: { type: Type.STRING },
                  dialogue_vi: { type: Type.STRING },
                  action_vi: { type: Type.STRING },
                },
                required: ['image_id', 'action_vi'],
              },
            },
          },
          required: ['story_summary', 'characters', 'panel_notes'],
        },
      },
    }));

    const parsed = JSON.parse((res.text ?? '{}').trim()) as {
      story_summary?: string;
      setting?: string;
      climax?: string;
      characters?: CharacterProfile[];
      panel_notes?: PanelTranslationNote[];
    };

    if (parsed.story_summary) rollingSummary = parsed.story_summary.trim();
    if (parsed.setting) settingText = parsed.setting.trim();
    if (parsed.climax) climaxText = parsed.climax.trim();

    if (Array.isArray(parsed.characters)) {
      for (const ch of parsed.characters) {
        if (!ch?.name) continue;
        const key = ch.name.trim().toLowerCase();
        const existing = characterMap.get(key);
        characterMap.set(key, {
          name: ch.name.trim(),
          role: (ch.role || existing?.role || 'Nhân vật').trim(),
          pronouns: (ch.pronouns || existing?.pronouns || 'cậu / anh').trim(),
          appearance: (ch.appearance || existing?.appearance || '').trim() || undefined,
          relationships: (ch.relationships || existing?.relationships || '').trim() || undefined,
        });
      }
    }

    if (Array.isArray(parsed.panel_notes)) {
      for (const note of parsed.panel_notes) {
        if (note?.image_id) {
          panelNotesMap.set(note.image_id, {
            image_id: note.image_id,
            dialogue_vi: (note.dialogue_vi || '').trim(),
            action_vi: (note.action_vi || '').trim(),
          });
        }
      }
    }
  }

  return {
    storySummary:
      rollingSummary ||
      'Diễn biến xuyên suốt các chương truyện theo trình tự thời gian liên tục.',
    setting: settingText || 'Bối cảnh diễn biến chính trong các chương truyện đã chọn.',
    climax: climaxText || 'Cao trào kịch tính được đẩy dần qua từng phân cảnh.',
    characters: Array.from(characterMap.values()),
    panelNotesMap,
  };
}

/**
 * Tầng 2: Viết kịch bản có hồn & Ánh xạ cảnh (4-5 ảnh/cảnh) dựa trên hồ sơ Tầng 1.
 * Xuất đồng thời Kịch bản sạch (1 khối liền mạch, không xuống dòng, cấm vcl/đéo)
 * và File .TSL v3 (`scenes` với `vertical_cascade` / `spotlight_grid`, `16:9` / `4:3` / `21:9`).
 */
export async function analyzeMangaRecapTsl(params: {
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
}): Promise<{
  tslDocument: TslDocument;
  cleanScriptText: string;
  storySummary: string;
  setting: string;
  climax: string;
  characters: CharacterProfile[];
}> {
  const {
    projectName,
    chapters,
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
  } = params;

  const ai = getAiClient();
  const projectDir = projectSlug
    ? resolveProjectDiskDir(projectSlug, rootPath)
    : undefined;

  // Tầng 1: Deep Story, Dialogue Translation & Character Bible (batches 8-10 images)
  const bible = await analyzeStoryTier1DeepPass({
    ai,
    chapters,
    approvedImages,
    projectRoot,
    projectDir,
  });

  // Tầng 2: Soulful Scriptwriting & Strict 4-5 Image Scene Mapping
  const groups = groupImagesForTslScenes(approvedImages, preferredGroupSize);
  const chapterOverview = chapters
    .map((c) => `- Chương ${c.chapterNumber}: ${c.title}`)
    .join('\n');
  const characterBibleText =
    bible.characters.length > 0
      ? bible.characters
          .map(
            (c) =>
              `- ${c.name} (${c.role}${c.appearance ? `; nhận diện: ${c.appearance}` : ''}${c.relationships ? `; quan hệ: ${c.relationships}` : ''}): xưng hô "${c.pronouns}"`
          )
          .join('\n')
      : '- Giữ xưng hô tiếng Việt nhất quán xuyên suốt các chương.';

  const tslRawScenes: Array<{
    chapter_index: number;
    text_segment: string;
    image_ids: string[];
    sub_beats: Array<{ image_id: string; cue_text: string; weight: number }>;
    layout_mode: FrameLayoutMode;
    mood: SceneMood;
  }> = [];

  let previousNarration = '';

  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const group = groups[gIdx];
    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];

    const tier1NotesForGroup = group
      .map((img, idx) => {
        const note = bible.panelNotesMap.get(img.id);
        return `Ảnh ${idx + 1} (${img.id}): Hành động="${note?.action_vi || 'Diễn biến tiếp theo'}" | Thoại Việt="${note?.dialogue_vi || 'Không có thoại'}"`;
      })
      .join('\n');

    const promptLines = [
      `Bạn đang thực hiện TẦNG 2 (Viết kịch bản có hồn & Ánh xạ cảnh) cho cảnh ${gIdx + 1}/${groups.length}.`,
      `HỒ SƠ CỐT TRUYỆN TẦNG 1:\n- Tóm tắt: ${bible.storySummary}\n- Bối cảnh: ${bible.setting}\n- Cao trào: ${bible.climax}`,
      `DANH SÁCH CHƯƠNG:\n${chapterOverview}`,
      `NHÂN VẬT & XƯNG HÔ NHẤT QUÁN:\n${characterBibleText}`,
      `GHI CHÚ TẦNG 1 CHO ${group.length} ẢNH TRONG CẢNH NÀY:\n${tier1NotesForGroup}`,
      previousNarration
        ? `CÂU KỂ LIỀN TRƯỚC ĐÓ (bắt buộc nối tiếp tự nhiên, không lặp ý, không đổi nhịp):\n"${previousNarration}"`
        : 'ĐÂY LÀ CẢNH MỞ ĐẦU CÂU CHUYỆN.',
      styleHint ? `CHỈ DẪN VĂN PHONG: ${styleHint}` : '',
      `QUY TẮC BẮT BUỘC:
1. Viết kịch bản có hồn, giàu cảm xúc, giải thích rõ hành động và diễn biến từng khung tranh thay vì kể rời rạc vô hồn; sử dụng văn nói giới trẻ tiếng Việt tự nhiên, hài hước gần gũi, dễ đọc thành tiếng, có meme nhẹ và hơi tục nhẹ cho vui nhưng tuyệt đối KHÔNG phản cảm, KHÔNG thô bạo.
2. CẤM TUYỆT ĐỐI từ "vcl" và từ "đéo" (kể cả mọi biến thể viết tắt hay chêm ký tự).
3. Giữ nguyên thứ tự diễn biến của ĐÚNG ${group.length} ảnh trong nhóm này: trả về ĐÚNG ${group.length} panel_beats theo đúng thứ tự image_id. Câu của ảnh nào mô tả đúng hành động/thoại ảnh đó ("nói đến đâu ảnh hiện đến đó"), không nhảy cóc sang ảnh khác.
4. KHÔNG làm ngắn quá mức, không gộp hay xóa diễn biến gốc; chỉ dùng dấu chấm (.) hợp lý khi câu dài để ngắt hơi; KHÔNG xuống dòng, KHÔNG thêm tiêu đề hay chú thích ngoặc vuông/ngoặc đơn.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    parts.push({ text: promptLines });

    for (let pIdx = 0; pIdx < group.length; pIdx++) {
      const img = group[pIdx];
      const inline = await loadApprovedImageInlineData(img, projectRoot, projectDir);
      parts.push({
        text: `[ẢNH ${pIdx + 1}/${group.length}] image_id="${img.id}" | Chương ${img.chapterNumber} | Trang ${img.pageIndex + 1}`,
      });
      parts.push({ inlineData: inline });
    }

    const res = await generateContentWithRetry(ai, (model) => ({
      model,
      contents: { parts },
      config: {
        systemInstruction:
          'Bạn là biên kịch recap manga tiếng Việt có hồn. Luôn xuất JSON hợp lệ ánh xạ đúng thứ tự từng image_id, dùng từ ngữ văn nói giới trẻ hài hước duyên dáng, tuyệt đối không dùng vcl hay đéo, không xuống dòng, không tiêu đề hay chú thích.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            panel_beats: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  image_id: { type: Type.STRING },
                  cue_text: { type: Type.STRING },
                },
                required: ['image_id', 'cue_text'],
              },
            },
            layout_mode: {
              type: Type.STRING,
              description: '"vertical_cascade" hoặc "spotlight_grid"',
            },
            mood: {
              type: Type.STRING,
              description: 'calm | mystery | tense | action_climax | dramatic',
            },
          },
          required: ['panel_beats', 'layout_mode', 'mood'],
        },
      },
    }));

    const parsed = JSON.parse((res.text ?? '{}').trim()) as {
      panel_beats?: Array<{ image_id: string; cue_text: string }>;
      layout_mode?: string;
      mood?: string;
    };

    const beatMap = new Map<string, string>();
    if (Array.isArray(parsed.panel_beats)) {
      for (const b of parsed.panel_beats) {
        if (b?.image_id && b?.cue_text) {
          beatMap.set(b.image_id, sanitizeCleanScriptSegment(b.cue_text));
        }
      }
    }

    const orderedBeats = group.map((img, idx) => {
      const tier1Note = bible.panelNotesMap.get(img.id);
      const fallbackText = tier1Note?.action_vi
        ? `${tier1Note.action_vi}${tier1Note.dialogue_vi ? ` với câu nói "${tier1Note.dialogue_vi}"` : ''}.`
        : `Tới khung hình trang ${img.pageIndex + 1} của chương ${img.chapterNumber}, diễn biến lại tiếp tục rẽ sang một bước ngoặt cực cuốn.`;
      const cue = beatMap.get(img.id) || sanitizeCleanScriptSegment(fallbackText);
      return {
        image_id: img.id,
        cue_text: cue,
        weight: Math.max(8, cue.length + (idx === 0 ? 4 : 0)),
      };
    });

    const combinedSentence = orderedBeats
      .map((b) => b.cue_text)
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();

    const validMoods = new Set<string>(Object.values(SceneMood));
    const normalizedMood = validMoods.has(parsed.mood || '')
      ? (parsed.mood as SceneMood)
      : SceneMood.TENSE;

    const fallbackAlt: FrameLayoutMode =
      gIdx % 2 === 0
        ? defaultFrameMode
        : defaultFrameMode === 'vertical_cascade'
          ? 'spotlight_grid'
          : 'vertical_cascade';
    const layoutMode = normalizeLayoutMode(parsed.layout_mode, fallbackAlt);

    tslRawScenes.push({
      chapter_index: group[0].chapterNumber,
      text_segment: combinedSentence,
      image_ids: group.map((img) => img.id),
      sub_beats: orderedBeats,
      layout_mode: layoutMode,
      mood: normalizedMood,
    });

    previousNarration = combinedSentence;
  }

  const tslDocument = buildTslDocument({
    projectName,
    aspectRatio: normalizeAspectRatio(aspectRatio, '16:9'),
    defaultFrameMode: normalizeLayoutMode(defaultFrameMode, 'spotlight_grid'),
    storySummary: bible.storySummary,
    setting: bible.setting,
    climax: bible.climax,
    characters: bible.characters,
    segments: tslRawScenes,
    externalVoiceDurationMs,
    speed,
  });

  const cleanScriptText = buildCleanScriptText(tslDocument.scenes);

  return {
    tslDocument,
    cleanScriptText,
    storySummary: bible.storySummary,
    setting: bible.setting,
    climax: bible.climax,
    characters: bible.characters,
  };
}

/**
 * Phân tích trực tiếp nội dung và nhịp ngắt nghỉ của file âm thanh Voice ngoài
 * bằng Gemini, căn khớp mốc thời gian (start_sec, end_sec) của từng câu và từng khung ảnh
 * trong File .TSL ("nói đến đâu, ảnh hiện đến đó").
 */
export async function alignExternalVoiceWithTsl(params: {
  audioBase64: string;
  mimeType: string;
  durationMs: number;
  tslDocument: TslDocument;
}): Promise<TslDocument> {
  const { audioBase64, mimeType, durationMs, tslDocument } = params;
  if (tslDocument.scenes.length === 0) {
    throw new Error('Chưa có danh sách cảnh .TSL để căn khớp giọng đọc.');
  }

  const ai = getAiClient();
  const totalSec = Math.max(1, Math.round((durationMs / 1000) * 1000) / 1000);

  const sceneGuideText = tslDocument.scenes
    .map((sc) => {
      const beatsText = sc.sub_beats
        .map((b, i) => `  - Ảnh ${i + 1} (${b.image_id}): "${b.cue_text}"`)
        .join('\n');
      return `Cảnh ${sc.scene_id} (Chương ${sc.chapter_index}): "${sc.text_segment}"\n${beatsText}`;
    })
    .join('\n\n');

  const promptText = [
    `Hãy nghe kỹ file âm thanh giọng đọc tiếng Việt đính kèm (tổng thời lượng thực tế: ${totalSec} giây).`,
    'Phân tích nội dung đang đọc, tốc độ đọc và các nhịp ngắt nghỉ giữa từng câu để xác định chính xác mốc thời gian start_sec và end_sec cho từng cảnh và từng bức ảnh (panel_timings) sao cho hình ảnh chuyển đúng theo lời kể ("nói đến đâu, ảnh hiện đến đó").',
    `DANH SÁCH CẢNH VÀ CÁC BỨC ẢNH CẦN KHỚP TỪ 0 ĐẾN ${totalSec} GIÂY:\n${sceneGuideText}`,
    'YÊU CẦU:\n- Các mốc start_sec và end_sec phải nối tiếp tăng dần liên tục từ 0 đến hết tổng thời lượng.\n- Xuất JSON khớp đúng schema.',
  ].join('\n\n');

  const audioPart = {
    inlineData: {
      mimeType: mimeType || 'audio/mpeg',
      data: audioBase64,
    },
  };

  const res = await generateContentWithRetry(ai, (model) => ({
    model,
    contents: { parts: [audioPart, { text: promptText }] },
    config: {
      systemInstruction:
        'Bạn là kỹ sư đồng bộ timeline âm thanh-hình ảnh. Hãy nghe chính xác giọng nói và khoảng nghỉ trong file âm thanh để trả về mốc thời gian start_sec, end_sec chính xác cho từng cảnh và từng panel.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          alignments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene_id: { type: Type.INTEGER },
                start_sec: { type: Type.NUMBER },
                end_sec: { type: Type.NUMBER },
                panel_timings: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      image_id: { type: Type.STRING },
                      start_sec: { type: Type.NUMBER },
                      end_sec: { type: Type.NUMBER },
                    },
                    required: ['image_id', 'start_sec', 'end_sec'],
                  },
                },
              },
              required: ['scene_id', 'start_sec', 'end_sec'],
            },
          },
        },
        required: ['alignments'],
      },
    },
  }));

  const parsed = JSON.parse((res.text ?? '{}').trim()) as {
    alignments?: Array<{
      scene_id: number;
      start_sec: number;
      end_sec: number;
      panel_timings?: Array<{ image_id: string; start_sec: number; end_sec: number }>;
    }>;
  };

  if (!Array.isArray(parsed.alignments) || parsed.alignments.length === 0) {
    throw new Error('Gemini không trả về được bảng mốc thời gian khớp giọng đọc.');
  }

  return applyExplicitTimestampsToTsl(tslDocument, parsed.alignments, durationMs);
}
