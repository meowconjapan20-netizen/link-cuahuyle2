import React from 'react';
import { AlertTriangle, Cpu, Flame, Gauge } from 'lucide-react';
import { LocalAiPowerMode } from '../types/manga';

export const TURBO_MAX_WARNING_TEXT =
  '⚠️ CẢNH BÁO TỐI ĐA CÔNG SUẤT: Chế độ này sẽ ngốn tới 90%–100% CPU và GPU/VRAM để đạt tốc độ nhanh nhất, có thể làm nóng máy hoặc gây giật lag các ứng dụng khác đang mở.';

export const CPU_ECO_NOTE_TEXT =
  'Chế độ chỉ dùng CPU: Máy mát, không tốn VRAM, chạy được trên mọi máy yếu nhưng thời gian chờ xử lý sẽ lâu hơn.';

export interface PowerPresetMeta {
  mode: LocalAiPowerMode;
  shortLabel: string;
  title: string;
  badge?: string;
  subtitle: string;
}

export const POWER_PRESETS: PowerPresetMeta[] = [
  {
    mode: 'cpu_eco',
    shortLabel: 'Mức 1 · Chỉ CPU',
    title: 'Mức 1 — Tiết kiệm / Chỉ dùng CPU',
    subtitle:
      '0% VRAM (num_gpu = 0) · Giới hạn ~45% luồng CPU · Nghỉ tản nhiệt 1200ms giữa các cụm ảnh.',
  },
  {
    mode: 'balanced_50_50',
    shortLabel: 'Mức 2 · 50% CPU+GPU',
    title: 'Mức 2 — Cân bằng / 50% CPU + 50% GPU',
    badge: 'Khuyên dùng',
    subtitle:
      'Chia tải ~2.5–3.5GB VRAM (num_gpu = 15) · 50% CPU · Nghỉ 300ms để vừa chạy AI vừa dùng Chrome/CapCut mượt.',
  },
  {
    mode: 'turbo_max',
    shortLabel: 'Mức 3 · Turbo Max',
    title: 'Mức 3 — Tối đa công suất (Turbo Max)',
    subtitle:
      'Nạp 100% GPU (num_gpu = 999) · Tối đa luồng CPU · Tự bật tăng tốc NVENC nếu có GPU NVIDIA.',
  },
];

interface PowerModeSelectorProps {
  value: LocalAiPowerMode;
  onChange: (mode: LocalAiPowerMode) => void;
  variant?: 'full' | 'compact';
  disabled?: boolean;
  testIdPrefix?: string;
}

export const PowerModeSelector: React.FC<PowerModeSelectorProps> = ({
  value,
  onChange,
  variant = 'full',
  disabled = false,
  testIdPrefix = 'power',
}) => {
  if (variant === 'compact') {
    return (
      <div
        role="radiogroup"
        aria-label="Mức hiệu năng phần cứng AI cục bộ"
        className="inline-flex items-center rounded-lg border border-white/15 bg-[#0B0E14] p-0.5 gap-0.5"
      >
        {POWER_PRESETS.map((preset) => {
          const active = value === preset.mode;
          const activeClasses =
            preset.mode === 'turbo_max'
              ? 'bg-gradient-to-r from-orange-600 to-rose-600 text-white shadow-sm'
              : preset.mode === 'cpu_eco'
                ? 'bg-sky-600/85 text-white'
                : 'bg-emerald-600 text-white';

          return (
            <button
              key={preset.mode}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              data-testid={`${testIdPrefix}-${preset.mode}`}
              onClick={() => onChange(preset.mode)}
              title={preset.title}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                active
                  ? activeClasses
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {preset.mode === 'cpu_eco' ? (
                <Cpu className="h-3 w-3 shrink-0" />
              ) : preset.mode === 'turbo_max' ? (
                <Flame className="h-3 w-3 shrink-0" />
              ) : (
                <Gauge className="h-3 w-3 shrink-0" />
              )}
              <span>{preset.shortLabel}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-200">
          Chế độ hiệu năng phần cứng (CPU / GPU Local AI)
        </span>
        <span className="text-[11px] text-slate-400">
          Áp dụng tức thì cho cả AI Ollama &amp; Bộ dựng Video
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Chọn mức hiệu năng phần cứng AI"
        className="grid gap-2.5 sm:grid-cols-3"
      >
        {POWER_PRESETS.map((preset) => {
          const active = value === preset.mode;
          const borderClass = !active
            ? 'border-white/10 bg-[#0B0E14] text-slate-300 hover:border-white/25'
            : preset.mode === 'turbo_max'
              ? 'border-orange-500 bg-orange-950/35 text-white'
              : preset.mode === 'cpu_eco'
                ? 'border-sky-500 bg-sky-950/30 text-white'
                : 'border-emerald-500 bg-emerald-950/25 text-white';

          return (
            <button
              key={preset.mode}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              data-testid={`${testIdPrefix}-${preset.mode}`}
              onClick={() => onChange(preset.mode)}
              className={`rounded-lg border p-3 text-left transition-colors disabled:opacity-50 ${borderClass}`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  {preset.mode === 'cpu_eco' ? (
                    <Cpu className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  ) : preset.mode === 'turbo_max' ? (
                    <Flame className="h-3.5 w-3.5 text-orange-400 shrink-0" />
                  ) : (
                    <Gauge className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  )}
                  {preset.shortLabel}
                </span>
                {preset.badge && (
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                    {preset.badge}
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-slate-300">
                {preset.subtitle}
              </p>
            </button>
          );
        })}
      </div>

      {value === 'cpu_eco' && (
        <div
          data-testid={`${testIdPrefix}-cpu-eco-note`}
          className="flex items-start gap-2 rounded-lg border border-sky-500/35 bg-sky-950/30 px-3 py-2 text-xs text-sky-100"
        >
          <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
          <span>{CPU_ECO_NOTE_TEXT}</span>
        </div>
      )}

      {value === 'turbo_max' && (
        <div
          role="alert"
          data-testid={`${testIdPrefix}-turbo-max-warning`}
          className="flex items-start gap-2 rounded-lg border border-orange-500/70 bg-gradient-to-r from-orange-950/75 to-rose-950/75 px-3.5 py-2.5 text-xs font-medium text-orange-100 shadow-sm"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-400" />
          <span>{TURBO_MAX_WARNING_TEXT.replace(/^⚠️\s*/, '')}</span>
        </div>
      )}
    </div>
  );
};
