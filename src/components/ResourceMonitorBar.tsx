import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  Loader2,
  OctagonX,
  Pause,
  Play,
  Power,
  Settings2,
  Sparkles,
} from 'lucide-react';
import {
  HardwareEncoderType,
  HardwareGuardrailState,
  LocalAiPowerMode,
  LocalAiStatusSnapshot,
  RenderControlState,
  SystemTelemetrySnapshot,
} from '../types/manga';
import {
  CPU_ECO_NOTE_TEXT,
  PowerModeSelector,
  TURBO_MAX_WARNING_TEXT,
} from './PowerModeSelector';

interface ResourceMonitorBarProps {
  activeProjectName?: string;
  telemetry: SystemTelemetrySnapshot | null;
  guardrail: HardwareGuardrailState;
  localAiStatus: LocalAiStatusSnapshot | null;
  localAiPowerMode: LocalAiPowerMode;
  onChangeLocalAiPowerMode: (mode: LocalAiPowerMode) => void;
  onReleaseVram: () => void;
  isReleasingVram?: boolean;
  releaseVramNotice?: string | null;
  onOpenSettings: () => void;
  onOpenInstallFolder: () => void;
  onTriggerBootstrap?: (model?: string) => void;
  openFolderNotice?: string | null;
  onPause: () => void;
  onResume: () => void;
  onAbort: () => void;
}

const ENCODER_BADGE: Record<HardwareEncoderType, string> = {
  [HardwareEncoderType.NVENC]: 'NVIDIA NVENC',
  [HardwareEncoderType.AMF]: 'AMD AMF',
  [HardwareEncoderType.QSV]: 'Intel QSV',
  [HardwareEncoderType.CPU_X264]: 'CPU x264',
};

function formatElapsedMs(ms?: number): string {
  const safe = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const ResourceMonitorBar: React.FC<ResourceMonitorBarProps> = ({
  activeProjectName,
  telemetry,
  guardrail,
  localAiStatus,
  localAiPowerMode,
  onChangeLocalAiPowerMode,
  onReleaseVram,
  isReleasingVram = false,
  releaseVramNotice,
  onOpenSettings,
  onOpenInstallFolder,
  onTriggerBootstrap,
  openFolderNotice,
  onPause,
  onResume,
  onAbort,
}) => {
  // Prefer client video render progress when Stage 4 canvas/MP4 export is active;
  // otherwise surface real live ServerJobTracker telemetry.
  const clientJobActive =
    guardrail.renderState === RenderControlState.RUNNING ||
    guardrail.renderState === RenderControlState.PAUSED;

  const serverJob = telemetry?.activeJob ?? null;

  const activeState: RenderControlState = clientJobActive
    ? guardrail.renderState
    : serverJob?.status ?? guardrail.renderState;

  const isRunning = activeState === RenderControlState.RUNNING;
  const isPaused = activeState === RenderControlState.PAUSED;
  const isActive = isRunning || isPaused;

  const activePercent = clientJobActive
    ? guardrail.progressPercent
    : serverJob?.percent ?? guardrail.progressPercent;

  const activeElapsedMs = clientJobActive
    ? guardrail.elapsedMs ?? 0
    : serverJob?.elapsedMs ?? 0;

  const activeLabel = clientJobActive
    ? `${guardrail.stepIndex ? `[Bước ${guardrail.stepIndex}/${guardrail.totalSteps || 3}] ` : ''}${guardrail.statusText}`
    : serverJob
      ? `[Bước ${serverJob.stepIndex}/${serverJob.totalSteps}] ${serverJob.stepLabel}`
      : guardrail.statusText;

  const encoder = telemetry?.detectedEncoder ?? guardrail.detectedEncoder;
  const hasLiveNvidia =
    Boolean(telemetry?.gpuAvailable) &&
    telemetry?.gpuUtilizationPercent !== null &&
    telemetry?.gpuUtilizationPercent !== undefined;

  const aiProvider = telemetry?.aiProvider ?? localAiStatus?.aiProvider ?? 'ollama';
  const ollamaRunning = telemetry?.ollamaRunning ?? localAiStatus?.ollamaRunning ?? false;
  const ollamaModel =
    telemetry?.ollamaModel && telemetry.ollamaModel !== 'auto'
      ? telemetry.ollamaModel
      : localAiStatus?.selectedModel || localAiStatus?.recommendedModel || 'auto';
  const showLocalResourceBanner =
    Boolean(localAiStatus) && aiProvider !== 'gemini';
  const resourcesReady = Boolean(localAiStatus?.resourcesReady);

  return (
    <section
      data-testid="resource-monitor-bar"
      aria-label="Giám sát phần cứng thực tế và tiến độ xử lý"
      className="border-b border-white/8 bg-[#10141D]"
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 text-xs text-slate-400 sm:px-6">
        {/* Real 1-second Hardware & Local AI Status */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {activeProjectName && (
            <>
              <span className="font-medium text-white truncate max-w-[200px]">
                Dự án: {activeProjectName}
              </span>
              <span aria-hidden="true" className="text-slate-600">
                |
              </span>
            </>
          )}

          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Cpu className="h-3.5 w-3.5 text-sky-400 shrink-0" />
            <span>CPU:</span>
            <strong className="text-slate-100" data-testid="telemetry-cpu">
              {telemetry ? `${telemetry.cpuUsagePercent}%` : '—'}
            </strong>
            <span className="text-slate-500">
              ({telemetry ? `${telemetry.cpuCores} nhân` : '...'})
            </span>
          </span>

          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>

          <span className="tabular-nums">
            RAM:{' '}
            <strong className="text-slate-100" data-testid="telemetry-ram">
              {telemetry
                ? `${telemetry.ramUsedGb}/${telemetry.ramTotalGb} GB`
                : '—'}
            </strong>{' '}
            <span className="text-slate-500">
              (App: {telemetry ? `${telemetry.appRamMb} MB` : `${guardrail.estimatedHeapMb} MB`})
            </span>
          </span>

          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>

          {hasLiveNvidia ? (
            <span className="tabular-nums" data-testid="telemetry-gpu">
              GPU:{' '}
              <strong className="text-emerald-300">
                {telemetry!.gpuName} · {telemetry!.gpuUtilizationPercent}%
              </strong>{' '}
              {telemetry!.vramUsedMb !== null && telemetry!.vramTotalMb !== null && (
                <span className="text-slate-300">
                  · VRAM {telemetry!.vramUsedMb}/{telemetry!.vramTotalMb} MB
                </span>
              )}
              {telemetry!.gpuTempC !== null && (
                <span className="text-amber-300"> · {telemetry!.gpuTempC}°C</span>
              )}
            </span>
          ) : (
            <span className="tabular-nums" data-testid="telemetry-gpu">
              Mã hóa:{' '}
              <strong className="text-slate-200">{ENCODER_BADGE[encoder]}</strong>
              {telemetry && !telemetry.gpuAvailable && (
                <span className="text-slate-500"> (Chạy CPU)</span>
              )}
            </span>
          )}

          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>

          <button
            type="button"
            onClick={onOpenSettings}
            data-testid="telemetry-ai-badge"
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              aiProvider === 'gemini'
                ? 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                : ollamaRunning
                  ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
            }`}
          >
            {aiProvider === 'gemini' ? (
              <>
                <Sparkles className="h-3 w-3" />
                AI: Gemini (Tùy chọn)
              </>
            ) : ollamaRunning ? (
              <>
                <Sparkles className="h-3 w-3" />
                Local AI: Ollama ({ollamaModel})
              </>
            ) : (
              <>
                <Settings2 className="h-3 w-3" />
                Local AI: Chưa bật Ollama (Nhấn cài đặt)
              </>
            )}
          </button>
        </div>

        {/* Hardware Power Level + VRAM Release + Real Step Progress */}
        <div className="flex flex-wrap items-center gap-2">
          <PowerModeSelector
            value={localAiPowerMode}
            onChange={onChangeLocalAiPowerMode}
            variant="compact"
            testIdPrefix="topbar-power"
          />

          <button
            type="button"
            data-testid="release-vram-btn"
            onClick={onReleaseVram}
            disabled={isReleasingVram}
            title="Hủy mọi tác vụ AI đang chạy, gửi keep_alive: 0 tới Ollama và giải phóng VRAM/CPU ngay lập tức"
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/45 bg-rose-950/50 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-600 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            {isReleasingVram ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Power className="h-3 w-3" />
            )}
            Dừng &amp; Xả VRAM ngay
          </button>

          {releaseVramNotice && (
            <span
              data-testid="release-vram-notice"
              className="rounded border border-emerald-500/40 bg-emerald-950/60 px-2 py-0.5 text-[11px] text-emerald-200"
            >
              {releaseVramNotice}
            </span>
          )}

          {activeLabel && (
            <span
              data-testid="telemetry-job-status"
              className={`tabular-nums max-w-[360px] truncate ${
                activeState === RenderControlState.ERROR
                  ? 'text-rose-300'
                  : activeState === RenderControlState.COMPLETED
                    ? 'text-emerald-300'
                    : 'text-slate-200'
              }`}
              title={activeLabel}
            >
              {activeLabel}
              {isActive ? ` (${activePercent}%)` : ''}
            </span>
          )}

          {isActive && (
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {formatElapsedMs(activeElapsedMs)}
            </span>
          )}

          {isRunning && (
            <button
              type="button"
              onClick={onPause}
              className="inline-flex items-center gap-1.5 rounded border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap shrink-0"
            >
              <Pause className="h-3.5 w-3.5" />
              Tạm dừng
            </button>
          )}

          {isPaused && (
            <button
              type="button"
              onClick={onResume}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              Tiếp tục
            </button>
          )}

          {isActive && (
            <button
              type="button"
              onClick={onAbort}
              className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/25 whitespace-nowrap shrink-0"
            >
              <OctagonX className="h-3.5 w-3.5" />
              Hủy
            </button>
          )}
        </div>
      </div>

      {isActive && (
        <div className="h-0.5 w-full bg-white/5 overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              isPaused ? 'bg-amber-400' : 'bg-rose-500'
            }`}
            style={{ width: `${Math.max(2, Math.min(100, activePercent))}%` }}
          />
        </div>
      )}

      {localAiPowerMode === 'turbo_max' && (
        <div
          role="alert"
          data-testid="turbo-max-warning"
          className="border-t border-orange-500/60 bg-gradient-to-r from-orange-950/80 via-rose-950/75 to-orange-950/80"
        >
          <div className="mx-auto flex max-w-[1440px] items-center gap-2 px-4 py-1.5 text-xs font-semibold text-orange-100 sm:px-6">
            <AlertTriangle className="h-4 w-4 shrink-0 text-orange-400" />
            <span>{TURBO_MAX_WARNING_TEXT.replace(/^⚠️\s*/, '')}</span>
          </div>
        </div>
      )}

      {localAiPowerMode === 'cpu_eco' && (
        <div
          data-testid="cpu-eco-note"
          className="border-t border-sky-500/35 bg-sky-950/35"
        >
          <div className="mx-auto flex max-w-[1440px] items-center gap-2 px-4 py-1.5 text-xs text-sky-100 sm:px-6">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            <span>{CPU_ECO_NOTE_TEXT}</span>
          </div>
        </div>
      )}

      {showLocalResourceBanner && !resourcesReady && (
        <div className="border-t border-amber-500/35 bg-amber-500/15">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
            <button
              type="button"
              data-testid="missing-resources-banner"
              onClick={onOpenInstallFolder}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-medium text-amber-100 hover:text-white focus:outline-none focus-visible:underline"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span className="leading-snug">
                Chưa cài đặt đủ tài nguyên AI cục bộ (Ollama / Model) — Một số chức năng tự động sẽ tạm khóa. Bấm vào đây để mở thư mục cài đặt hoặc tải tài nguyên ngay
              </span>
            </button>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {openFolderNotice && (
                <span
                  data-testid="open-folder-notice"
                  className="rounded border border-amber-400/35 bg-amber-950/60 px-2 py-0.5 font-mono text-[11px] text-amber-200"
                >
                  {openFolderNotice}
                </span>
              )}

              {onTriggerBootstrap && (
                <button
                  type="button"
                  data-testid="banner-download-resources-btn"
                  onClick={() =>
                    onTriggerBootstrap(localAiStatus?.recommendedModel)
                  }
                  disabled={Boolean(localAiStatus?.bootstrap.inProgress)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
                >
                  {localAiStatus?.bootstrap.inProgress ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Đang tải ({localAiStatus.bootstrap.percent}%)
                    </>
                  ) : (
                    <>
                      <Download className="h-3 w-3" />
                      Tải tài nguyên ngay
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={onOpenInstallFolder}
                className="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-[#0B0E14]/70 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-950/70 whitespace-nowrap"
              >
                <FolderOpen className="h-3 w-3" />
                Mở thư mục
              </button>
            </div>
          </div>
        </div>
      )}

      {showLocalResourceBanner && resourcesReady && (
        <div
          data-testid="resources-ready-banner"
          className="border-t border-emerald-500/30 bg-emerald-500/12"
        >
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-xs text-emerald-200 sm:px-6">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate">
                Tài nguyên AI cục bộ đã sẵn sàng (Ollama + Model tại{' '}
                <span className="font-mono">{localAiStatus?.runtimeDir}</span>) — Đã mở khóa toàn bộ tính năng phân tích vô hạn
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {openFolderNotice && (
                <span
                  data-testid="open-folder-notice"
                  className="rounded border border-emerald-400/35 bg-emerald-950/60 px-2 py-0.5 font-mono text-[11px] text-emerald-200"
                >
                  {openFolderNotice}
                </span>
              )}
              <button
                type="button"
                onClick={onOpenInstallFolder}
                className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-[#0B0E14]/60 px-2 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-950/60 whitespace-nowrap"
              >
                <FolderOpen className="h-3 w-3" />
                Mở thư mục cài đặt
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
