import crypto from 'node:crypto';
import os from 'node:os';
import {
  CharacterProfile,
  LocalAiPowerMode,
  MangaImage,
  PerformanceMode,
} from '../src/types/manga.ts';

export interface OllamaHardwareCallOptions {
  num_ctx: number;
  num_predict: number;
  num_gpu: number;
  num_thread: number;
  temperature: number;
}

export interface LocalAiPowerProfile {
  mode: LocalAiPowerMode;
  shortLabel: string;
  title: string;
  description: string;
  noteOrWarning?: string;
  isWarning?: boolean;
  thermalRestMs: number;
  mappedPerformanceMode: PerformanceMode;
  ollamaOptions: OllamaHardwareCallOptions;
}

export const TURBO_MAX_WARNING_TEXT =
  '⚠️ CẢNH BÁO TỐI ĐA CÔNG SUẤT: Chế độ này sẽ ngốn tới 90%–100% CPU và GPU/VRAM để đạt tốc độ nhanh nhất, có thể làm nóng máy hoặc gây giật lag các ứng dụng khác đang mở.';

export const CPU_ECO_NOTE_TEXT =
  'Chế độ chỉ dùng CPU: Máy mát, không tốn VRAM, chạy được trên mọi máy yếu nhưng thời gian chờ xử lý sẽ lâu hơn.';

export function normalizeLocalAiPowerMode(
  raw?: unknown
): LocalAiPowerMode {
  if (raw === 'cpu_eco' || raw === 'balanced_50_50' || raw === 'turbo_max') {
    return raw;
  }
  return 'balanced_50_50';
}

export function buildOllamaHardwareProfile(
  rawMode?: unknown,
  cpuCount = os.cpus().length || 4
): LocalAiPowerProfile {
  const mode = normalizeLocalAiPowerMode(rawMode);
  const safeCores = Math.max(2, Math.floor(cpuCount || 4));

  if (mode === 'cpu_eco') {
    return {
      mode,
      shortLabel: 'Mức 1 · Chỉ CPU',
      title: 'Mức 1 — Tiết kiệm / Chỉ dùng CPU (Máy yếu, không card rời)',
      description: '0% VRAM (num_gpu=0) · Giới hạn 45% luồng CPU · Nghỉ tản nhiệt 1200ms',
      noteOrWarning: CPU_ECO_NOTE_TEXT,
      isWarning: false,
      thermalRestMs: 1200,
      mappedPerformanceMode: PerformanceMode.SAFE_LOW_VRAM,
      ollamaOptions: {
        num_ctx: 8192,
        num_predict: 1024,
        num_gpu: 0,
        num_thread: Math.max(2, Math.floor(safeCores * 0.45)),
        temperature: 0.5,
      },
    };
  }

  if (mode === 'turbo_max') {
    return {
      mode,
      shortLabel: 'Mức 3 · Turbo Max',
      title: 'Mức 3 — Tối đa công suất (Turbo Max Speed)',
      description: 'Nạp 100% GPU (num_gpu=999) · Tối đa luồng CPU · Bật NVENC nếu có GPU NVIDIA',
      noteOrWarning: TURBO_MAX_WARNING_TEXT,
      isWarning: true,
      thermalRestMs: 0,
      mappedPerformanceMode: PerformanceMode.MAX_BOOST,
      ollamaOptions: {
        num_ctx: 8192,
        num_predict: 1024,
        num_gpu: 999,
        num_thread: safeCores,
        temperature: 0.55,
      },
    };
  }

  return {
    mode: 'balanced_50_50',
    shortLabel: 'Mức 2 · 50% CPU+GPU',
    title: 'Mức 2 — Cân bằng / 50% CPU + 50% GPU (Khuyên dùng)',
    description: 'Chia tải ~2.5–3.5GB VRAM (num_gpu=15) · 50% luồng CPU · Nghỉ 300ms vẫn mở CapCut/Chrome mượt',
    isWarning: false,
    thermalRestMs: 300,
    mappedPerformanceMode: PerformanceMode.AUTO,
    ollamaOptions: {
      num_ctx: 8192,
      num_predict: 1024,
      num_gpu: 15,
      num_thread: Math.max(2, Math.floor(safeCores * 0.5)),
      temperature: 0.55,
    },
  };
}

/**
 * Keeps Rolling Memory compact (constant O(1) size even across 100+ chapters)
 * so prompt + 4-5 resized images always stays cleanly under 8192 tokens.
 */
export function compactRollingSummary(text: string, maxChars = 900): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  // Keep opening premise + latest developments
  const headLen = Math.floor(maxChars * 0.35);
  const tailLen = maxChars - headLen - 5;
  return `${clean.slice(0, headLen).trim()} ... ${clean.slice(clean.length - tailLen).trim()}`;
}

export function compactCharacterBible(
  characters: CharacterProfile[],
  maxItems = 12
): string {
  if (!characters || characters.length === 0) {
    return '- Giữ tên và xưng hô tiếng Việt nhất quán xuyên suốt các chương.';
  }
  const slice = characters.slice(-maxItems);
  return slice
    .map(
      (c) =>
        `- ${c.name} (${c.role}): xưng hô "${c.pronouns}"${c.relationships ? ` · ${c.relationships.slice(0, 60)}` : ''}`
    )
    .join('\n');
}

export function buildDraftSignature(
  projectName: string,
  approvedImages: MangaImage[],
  preferredGroupSize: 4 | 5
): string {
  const hash = crypto.createHash('sha1');
  hash.update(projectName || '');
  hash.update(`|g=${preferredGroupSize}|n=${approvedImages.length}|`);
  for (const img of approvedImages) {
    hash.update(`${img.id}:${img.chapterNumber}:${img.pageIndex};`);
  }
  return hash.digest('hex').slice(0, 20);
}
