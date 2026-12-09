import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Edit3,
  FileCode2,
  FileText,
  Film,
  FolderArchive,
  FolderOpen,
  Layers,
  Loader2,
  Lock,
  OctagonX,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Wand2,
} from 'lucide-react';
import {
  ChapterInput,
  CharacterProfile,
  DraftCheckpointSummary,
  ExternalVoiceTrack,
  FrameLayoutMode,
  LocalAiPowerMode,
  LocalAiStatusSnapshot,
  MangaImage,
  RecapScene,
  SceneMood,
  TslDocument,
  VideoAspectRatio,
  VoiceSettings,
} from '../types/manga';
import { PowerModeSelector } from './PowerModeSelector';
import {
  estimateVietnameseSpeechDurationMs,
  filterApprovedImages,
  formatDurationMs,
} from '../utils/mangaPipeline';
import {
  buildCleanScriptText,
  containsBannedWords,
} from '../utils/tslPipeline';

interface ScriptVoiceStepProps {
  projectName: string;
  projectFolderSlug: string;
  chapters: ChapterInput[];
  images: MangaImage[];
  scenes: RecapScene[];
  tslDocument?: TslDocument;
  cleanScriptText?: string;
  storySummary?: string;
  setting?: string;
  climax?: string;
  characters?: CharacterProfile[];
  externalVoice?: ExternalVoiceTrack;
  hasUploadedAudioFile: boolean;
  aspectRatio: VideoAspectRatio;
  defaultFrameMode: FrameLayoutMode;
  voiceSettings: VoiceSettings;
  localAiStatus: LocalAiStatusSnapshot | null;
  localAiPowerMode: LocalAiPowerMode;
  onChangeLocalAiPowerMode: (mode: LocalAiPowerMode) => void;
  draftSummary?: DraftCheckpointSummary | null;
  onClearDraft?: () => Promise<void> | void;
  onTriggerBootstrap?: (model?: string) => Promise<void>;
  isAnalyzingAi: boolean;
  aiError: string | null;
  isSyncingVoice: boolean;
  voiceSyncError: string | null;
  onUpdateVideoLayout: (patch: {
    aspectRatio?: VideoAspectRatio;
    defaultFrameMode?: FrameLayoutMode;
  }) => void;
  onUploadExternalVoice: (file: File) => Promise<void>;
  onSyncExternalVoiceWithGemini: () => Promise<void>;
  onClearExternalVoice: () => void;
  onImportTslFile: (file: File) => Promise<void>;
  onRunAiAnalysis: (
    styleHint: string,
    options?: {
      preferredGroupSize?: 4 | 5;
      aspectRatio?: VideoAspectRatio;
      defaultFrameMode?: FrameLayoutMode;
    }
  ) => void;
  onCancelAiAnalysis?: () => void;
  onInitManualScript: (preferredGroupSize?: 4 | 5) => void;
  onUpdateScene: (sceneId: string, patch: Partial<RecapScene>) => void;
  onDownloadFilteredImagesZip: () => Promise<void>;
  onProceedToPreview: () => void;
  onOpenSettings?: () => void;
  onOpenInstallFolder?: () => void;
}

const MOOD_LABELS: Array<{ value: SceneMood; label: string }> = [
  { value: SceneMood.CALM, label: 'Êm dịu / Dẫn dắt' },
  { value: SceneMood.MYSTERY, label: 'Bí ẩn / Hồi hộp' },
  { value: SceneMood.TENSE, label: 'Căng thẳng / Đối đầu' },
  { value: SceneMood.ACTION_CLIMAX, label: 'Cao trào / Chiến đấu' },
  { value: SceneMood.DRAMATIC, label: 'Kịch tính / Bùng nổ' },
];

export const ScriptVoiceStep: React.FC<ScriptVoiceStepProps> = ({
  projectFolderSlug,
  images,
  scenes,
  tslDocument,
  cleanScriptText,
  storySummary,
  setting,
  climax,
  characters,
  externalVoice,
  hasUploadedAudioFile,
  aspectRatio,
  defaultFrameMode,
  voiceSettings,
  localAiStatus,
  localAiPowerMode,
  onChangeLocalAiPowerMode,
  draftSummary,
  onClearDraft,
  onTriggerBootstrap,
  isAnalyzingAi,
  aiError,
  isSyncingVoice,
  voiceSyncError,
  onUpdateVideoLayout,
  onUploadExternalVoice,
  onSyncExternalVoiceWithGemini,
  onClearExternalVoice,
  onImportTslFile,
  onRunAiAnalysis,
  onCancelAiAnalysis,
  onInitManualScript,
  onUpdateScene,
  onDownloadFilteredImagesZip,
  onProceedToPreview,
  onOpenSettings,
  onOpenInstallFolder,
}) => {
  const [styleHint, setStyleHint] = useState(
    'Văn nói giới trẻ tự nhiên, hài hước gần gũi, dễ đọc thành tiếng, có meme nhẹ và hơi tục nhẹ cho vui nhưng tuyệt đối không phản cảm hay thô bạo, giữ mạch nối tiếp mượt mà giữa các chương.'
  );
  const [preferredGroupSize, setPreferredGroupSize] = useState<4 | 5>(4);
  const [copiedType, setCopiedType] = useState<'script' | 'tsl' | null>(null);
  const [showTslJsonPreview, setShowTslJsonPreview] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);

  const voiceFileInputRef = useRef<HTMLInputElement | null>(null);
  const tslFileInputRef = useRef<HTMLInputElement | null>(null);

  const approvedImages = useMemo(() => filterApprovedImages(images), [images]);
  const imageMap = useMemo(
    () => new Map(approvedImages.map((img) => [img.id, img])),
    [approvedImages]
  );

  const totalDurationMs = useMemo(
    () => scenes.reduce((acc, s) => acc + s.durationMs, 0),
    [scenes]
  );

  const isMissingLocalResources = Boolean(
    localAiStatus &&
      localAiStatus.aiProvider !== 'gemini' &&
      !localAiStatus.resourcesReady
  );

  const resolvedCleanScript = useMemo(() => {
    if (cleanScriptText && cleanScriptText.trim()) return cleanScriptText;
    if (tslDocument?.scenes?.length) {
      return buildCleanScriptText(tslDocument.scenes);
    }
    if (scenes.length > 0) {
      return buildCleanScriptText(
        scenes.map((s) => ({ text_segment: s.narration_text }))
      );
    }
    return '';
  }, [cleanScriptText, tslDocument, scenes]);

  const resolvedTslJson = useMemo(() => {
    if (!tslDocument) return '';
    return JSON.stringify(tslDocument, null, 2);
  }, [tslDocument]);

  const handleCopyText = async (type: 'script' | 'tsl', content: string) => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 1800);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleDownloadFile = (
    content: string,
    filename: string,
    mimeType: string
  ) => {
    if (!content) return;
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVoiceFilePicked = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    try {
      await onUploadExternalVoice(file);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Không thể nạp file voice ngoài.'
      );
    }
  };

  const handleTslFilePicked = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    await onImportTslFile(file);
  };

  const handleZipExportClick = async () => {
    setUploadError(null);
    setIsDownloadingZip(true);
    try {
      await onDownloadFilteredImagesZip();
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Không thể tải thư mục ảnh ZIP.'
      );
    } finally {
      setIsDownloadingZip(false);
    }
  };

  if (approvedImages.length === 0) {
    return (
      <div className="mx-auto max-w-[1160px] px-6 py-16 text-center">
        <h2 className="font-display text-xl font-semibold text-white">
          Chưa có ảnh nào được duyệt từ Bước 2
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Hãy tích chọn ít nhất 1 trang truyện ở tab Kiểm duyệt để AI phân tích 2
          tầng và tạo Kịch bản sạch + File .TSL.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-8 px-6 py-8">
      {/* Header & Main Triggers */}
      <div className="flex flex-col gap-5 border-b border-white/10 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {localAiStatus?.aiProvider === 'gemini' ? (
              <span className="inline-flex items-center gap-1.5 rounded bg-sky-500/15 px-2.5 py-1 font-medium text-sky-300">
                <Sparkles className="h-3.5 w-3.5" />
                Chế độ phụ: Gemini API Đám mây
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded bg-emerald-500/15 px-2.5 py-1 font-medium text-emerald-300">
                <Cpu className="h-3.5 w-3.5" />
                Local AI Vô Hạn (Ollama {localAiStatus?.selectedModel || 'auto'} + OCR Cục bộ · Không cần API Key)
              </span>
            )}
          </div>
          <h1 className="font-display text-2xl font-semibold text-white">
            Phân tích Truyện 2 Tầng, Kịch bản sạch &amp; File Timeline .TSL
          </h1>
          <p className="text-sm text-slate-400">
            Bước A trích xuất thoại cục bộ bằng OCR (Tesseract) từ{' '}
            <strong className="text-slate-200">
              {approvedImages.length} ảnh đã duyệt
            </strong>
            ; Bước B AI đọc đầu–giữa–cuối, xuất{' '}
            <strong className="text-emerald-300">Kịch bản sạch</strong> (1 khối
            liền mạch, không xuống dòng) và{' '}
            <strong className="text-sky-300">File .TSL</strong> (4–5 ảnh/cảnh).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <input
            ref={tslFileInputRef}
            type="file"
            accept=".tsl,.json,application/json"
            onChange={handleTslFilePicked}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => tslFileInputRef.current?.click()}
            disabled={isAnalyzingAi}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#151B26] px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:bg-[#1E2636] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Nạp file .TSL có sẵn
          </button>

          <button
            type="button"
            onClick={() => onInitManualScript(preferredGroupSize)}
            disabled={isAnalyzingAi}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#151B26] px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-[#1E2636] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Edit3 className="h-3.5 w-3.5" />
            Khởi tạo Kịch bản &amp; .TSL mẫu
          </button>

          <button
            type="button"
            data-testid="run-ai-analysis-btn"
            onClick={() =>
              onRunAiAnalysis(styleHint, {
                preferredGroupSize,
                aspectRatio,
                defaultFrameMode,
              })
            }
            disabled={isAnalyzingAi || isMissingLocalResources}
            title={
              isMissingLocalResources
                ? 'Chức năng phân tích Local AI tự động tạm khóa vì chưa có Ollama & Model trong ./runtime/'
                : undefined
            }
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isAnalyzingAi ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Đang chạy OCR + AI Phân tích...
              </>
            ) : isMissingLocalResources ? (
              <>
                <Lock className="h-4 w-4" />
                Phân tích Local AI (Tạm khóa — Thiếu tài nguyên)
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                {localAiStatus?.aiProvider === 'gemini'
                  ? 'Phân tích Gemini AI → Kịch bản + .TSL'
                  : 'Phân tích Local AI Vô hạn → Kịch bản + .TSL'}
              </>
            )}
          </button>

          {isAnalyzingAi && onCancelAiAnalysis && (
            <button
              type="button"
              onClick={onCancelAiAnalysis}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/60 whitespace-nowrap shrink-0"
            >
              <OctagonX className="h-4 w-4" />
              Dừng ngay
            </button>
          )}
        </div>
      </div>

      {/* Ollama Portable Readiness Banner (when using Local AI default and resources or daemon aren't ready) */}
      {localAiStatus &&
        localAiStatus.aiProvider !== 'gemini' &&
        (!localAiStatus.resourcesReady || !localAiStatus.ollamaRunning) && (
          <div
            data-testid="local-ai-setup-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-950/25 px-4 py-3 text-xs text-amber-100"
          >
            <div className="space-y-1 min-w-0">
              <div className="font-semibold">
                {!localAiStatus.resourcesReady
                  ? `Tạm khóa Phân tích Local AI tự động (${localAiStatus.missingResourcesReason || 'Thiếu Ollama / Model'})`
                  : `Chưa bật máy chủ Ollama tại ${localAiStatus.ollamaHost}`}
              </div>
              <p className="text-[11px] text-amber-200/80">
                Toàn bộ Ollama &amp; Model cần nằm trong{' '}
                <span className="font-mono">{localAiStatus.runtimeDir}</span> (ổ đĩa chứa app, không ghi ổ C). Chức năng{' '}
                <strong>Nạp file .TSL có sẵn</strong>, <strong>Khởi tạo Kịch bản &amp; .TSL mẫu</strong> và <strong>Voice ngoài</strong> vẫn hoạt động bình thường.
              </p>
              {localAiStatus.bootstrap.inProgress && (
                <div className="pt-1 font-mono text-[11px] text-emerald-300">
                  {localAiStatus.bootstrap.message} ({localAiStatus.bootstrap.percent}%)
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onOpenInstallFolder && (
                <button
                  type="button"
                  onClick={onOpenInstallFolder}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/30"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Mở thư mục cài đặt
                </button>
              )}
              {onTriggerBootstrap && (
                <button
                  type="button"
                  onClick={() => onTriggerBootstrap(localAiStatus.recommendedModel)}
                  disabled={localAiStatus.bootstrap.inProgress}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {localAiStatus.bootstrap.inProgress ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Tải &amp; Khởi chạy Ollama Portable
                </button>
              )}
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="rounded-lg border border-white/20 bg-[#0B0E14] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
                >
                  Cài đặt Local AI
                </button>
              )}
            </div>
          </div>
        )}

      {/* Auto-Save Draft Checkpoint Banner (Resume across 100+ chapters) */}
      {draftSummary?.hasDraft && (
        <div
          data-testid="draft-checkpoint-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-950/25 px-4 py-2.5 text-xs text-emerald-100"
        >
          <div className="space-y-0.5">
            <div className="font-semibold">
              Đã lưu nháp tiến độ tự động: cụm {draftSummary.completedClusters}/{draftSummary.totalClusters} ({draftSummary.completedImages}/{draftSummary.totalImages} ảnh)
            </div>
            <div className="text-[11px] text-emerald-200/80">
              Lần chạy tiếp theo sẽ tự động nối tiếp từ cụm còn lại mà không mất công phân tích lại từ đầu.
            </div>
          </div>
          {onClearDraft && (
            <button
              type="button"
              data-testid="clear-draft-btn"
              onClick={() => onClearDraft()}
              disabled={isAnalyzingAi}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-[#0B0E14] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-rose-500/40 hover:text-rose-200 disabled:opacity-50 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Xóa nháp chạy lại từ đầu
            </button>
          )}
        </div>
      )}

      {/* Config Grid: Left = Storytelling, Hardware Power & Layout Settings | Right = External Voice Sync (No TTS API) */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4 rounded-xl border border-white/10 bg-[#131822] p-4">
          <PowerModeSelector
            value={localAiPowerMode}
            onChange={onChangeLocalAiPowerMode}
            variant="full"
            testIdPrefix="step3-power"
          />

          <div className="space-y-2 border-t border-white/10 pt-3">
            <label
              htmlFor="ai-style-hint"
              className="block text-xs font-semibold text-slate-200"
            >
              Chỉ dẫn văn phong &amp; mạch kể (Khóa cấm vcl / đéo &amp; giữ liền mạch)
            </label>
            <textarea
              id="ai-style-hint"
              rows={2}
              value={styleHint}
              onChange={(e) => setStyleHint(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-rose-500 focus:outline-none"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="tsl-group-size"
                className="block text-[11px] text-slate-400 mb-1"
              >
                Số ảnh mỗi cảnh (.TSL)
              </label>
              <select
                id="tsl-group-size"
                value={preferredGroupSize}
                onChange={(e) =>
                  setPreferredGroupSize(Number(e.target.value) === 5 ? 5 : 4)
                }
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 focus:border-rose-500 focus:outline-none"
              >
                <option value={4}>4 ảnh / cảnh (Cân đối)</option>
                <option value={5}>5 ảnh / cảnh (Nhịp nhanh)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="video-aspect-ratio"
                className="block text-[11px] text-slate-400 mb-1"
              >
                Tỉ lệ khung nền trắng
              </label>
              <select
                id="video-aspect-ratio"
                value={aspectRatio}
                onChange={(e) =>
                  onUpdateVideoLayout({
                    aspectRatio: e.target.value as VideoAspectRatio,
                  })
                }
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 focus:border-rose-500 focus:outline-none"
              >
                <option value="16:9">16:9 (1920×1080)</option>
                <option value="4:3">4:3 (1440×1080)</option>
                <option value="21:9">21:9 (2560×1080)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="default-frame-mode"
                className="block text-[11px] text-slate-400 mb-1"
              >
                Kiểu dựng cảnh mặc định
              </label>
              <select
                id="default-frame-mode"
                value={defaultFrameMode}
                onChange={(e) =>
                  onUpdateVideoLayout({
                    defaultFrameMode: e.target.value as FrameLayoutMode,
                  })
                }
                className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 focus:border-rose-500 focus:outline-none"
              >
                <option value="spotlight_grid">
                  Kiểu 2: Khung nhiều ô
                </option>
                <option value="vertical_cascade">
                  Kiểu 1: Ghép dọc từ trên xuống
                </option>
              </select>
            </div>
          </div>
        </div>

        {/* Right: External Voice Upload & Offline FFmpeg / Optional Gemini Sync */}
        <div className="lg:col-span-5 rounded-xl border border-white/10 bg-[#131822] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">
              Nhập Voice ngoài &amp; Khớp nhịp tự động
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                externalVoice
                  ? externalVoice.aiAligned
                    ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/30'
                    : 'bg-sky-600/25 text-sky-300 border border-sky-500/30'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {externalVoice
                ? externalVoice.aiAligned
                  ? 'Đã khớp nhịp đọc'
                  : 'Đã nạp Voice ngoài'
                : 'Chưa nạp voice (vẫn xuất đủ file)'}
            </span>
          </div>

          <input
            ref={voiceFileInputRef}
            type="file"
            accept=".mp3,.wav,.m4a,.ogg,audio/*"
            onChange={handleVoiceFilePicked}
            className="hidden"
          />

          <div className="rounded-lg border border-dashed border-white/15 bg-[#0B0E14] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-200 truncate">
                  {externalVoice
                    ? `File: ${externalVoice.fileName}`
                    : 'Tải lên file Voice có sẵn (.mp3, .wav, .m4a, .ogg)'}
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  {externalVoice
                    ? `Thời lượng: ${formatDurationMs(externalVoice.durationMs)} · ${
                        externalVoice.syncNote || 'Đã đồng bộ vào .TSL'
                      }`
                    : 'FFmpeg ngoại tuyến tự bắt điểm ngắt nghỉ & khớp mốc start_sec / end_sec (không giới hạn API).'}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => voiceFileInputRef.current?.click()}
                  disabled={isSyncingVoice}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20 disabled:opacity-50 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {externalVoice ? 'Đổi file' : 'Chọn file Voice'}
                </button>
                {externalVoice && (
                  <button
                    type="button"
                    onClick={onClearExternalVoice}
                    aria-label="Xóa file voice ngoài"
                    className="rounded-lg border border-white/10 p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {externalVoice?.objectUrl && (
              <audio
                controls
                src={externalVoice.objectUrl}
                className="w-full h-8"
              />
            )}

            {externalVoice && scenes.length > 0 && (
              <button
                type="button"
                onClick={onSyncExternalVoiceWithGemini}
                disabled={isSyncingVoice || !hasUploadedAudioFile}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
              >
                {isSyncingVoice ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Đang phân tích nhịp ngắt nghỉ &amp; căn mốc .TSL...
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3.5 w-3.5" />
                    Căn khớp nhịp giọng đọc vào .TSL (Offline FFmpeg)
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {uploadError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/40 bg-rose-950/35 px-4 py-3 text-sm text-rose-200"
        >
          {uploadError}
        </div>
      )}

      {aiError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/40 bg-rose-950/35 px-4 py-3 text-sm text-rose-200"
        >
          <span>{aiError}</span>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap shrink-0"
            >
              Mở Cài đặt Local AI
            </button>
          )}
        </div>
      )}

      {voiceSyncError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-950/35 px-4 py-3 text-sm text-amber-200"
        >
          <span>{voiceSyncError}</span>
          {onOpenSettings && voiceSyncError.includes('GEMINI_API_KEY') && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 whitespace-nowrap shrink-0"
            >
              Mở Cài đặt AI
            </button>
          )}
        </div>
      )}

      {/* Tier 1 Deep Analysis: Story Arc, Setting, Climax & Character Bible */}
      {(storySummary || setting || climax || (characters && characters.length > 0)) && (
        <section className="rounded-xl border border-white/10 bg-[#131822] p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Users className="h-4 w-4 text-emerald-400" />
            <span>Hồ sơ Tầng 1 · Toàn chương, Bối cảnh, Cao trào &amp; Nhân vật</span>
          </div>
          {storySummary && (
            <p className="text-xs leading-relaxed text-slate-300">
              {storySummary}
            </p>
          )}
          {(setting || climax) && (
            <div className="grid gap-2 sm:grid-cols-2 text-xs">
              {setting && (
                <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-slate-300">
                  <strong className="text-slate-100">Bối cảnh:</strong> {setting}
                </div>
              )}
              {climax && (
                <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-slate-300">
                  <strong className="text-slate-100">Cao trào:</strong> {climax}
                </div>
              )}
            </div>
          )}
          {characters && characters.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {characters.map((ch, idx) => (
                <div
                  key={`${ch.name}-${idx}`}
                  className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-1.5 text-xs space-y-0.5"
                >
                  <div>
                    <span className="font-semibold text-white">{ch.name}</span>
                    <span className="text-slate-400"> · {ch.role}</span>
                    <span className="text-emerald-400"> · Xưng hô: {ch.pronouns}</span>
                  </div>
                  {(ch.appearance || ch.relationships) && (
                    <div className="text-[11px] text-slate-400">
                      {ch.appearance ? `Nhận diện: ${ch.appearance}` : ''}
                      {ch.appearance && ch.relationships ? ' · ' : ''}
                      {ch.relationships ? `Quan hệ: ${ch.relationships}` : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Dual Export Results + CapCut Package Downloads */}
      {scenes.length > 0 ? (
        <div className="space-y-6">
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Bản A: Kịch bản sạch */}
            <section
              data-testid="clean-script-panel"
              className="lg:col-span-7 rounded-xl border border-emerald-500/30 bg-[#111918] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Bản A · Kịch bản sạch (1 khối liền mạch · Không xuống dòng)
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyText('script', resolvedCleanScript)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B0E14] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
                  >
                    {copiedType === 'script' ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        Đã chép
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Chép
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadFile(
                        resolvedCleanScript,
                        `kich-ban-sach-${projectFolderSlug || 'manga'}.txt`,
                        'text/plain;charset=utf-8'
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Tải .TXT
                  </button>
                </div>
              </div>

              <div
                data-testid="clean-script-output"
                className="max-h-48 overflow-y-auto rounded-lg border border-white/10 bg-[#0B0E14] p-3.5 text-sm leading-relaxed text-slate-100 select-all"
              >
                {resolvedCleanScript}
              </div>
            </section>

            {/* Bản B: File .TSL + Export ảnh CapCut */}
            <section
              data-testid="tsl-file-panel"
              className="lg:col-span-5 rounded-xl border border-sky-500/30 bg-[#101622] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-sky-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Bản B · File .TSL &amp; Bộ xuất CapCut
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTslJsonPreview((v) => !v)}
                    className="rounded-lg border border-white/15 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                  >
                    {showTslJsonPreview ? 'Ẩn JSON' : 'Xem JSON'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyText('tsl', resolvedTslJson)}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10"
                  >
                    {copiedType === 'tsl' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Chép
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadFile(
                        resolvedTslJson,
                        `${projectFolderSlug || 'manga'}.tsl`,
                        'application/json;charset=utf-8'
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Tải .TSL
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs text-slate-300 tabular-nums">
                <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2">
                  Cảnh: <strong className="text-white">{scenes.length}</strong> (4–5 ảnh/cảnh)
                </div>
                <div className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2">
                  Nền: <strong className="text-white">#FFFFFF</strong> · {aspectRatio}
                </div>
              </div>

              <button
                type="button"
                onClick={handleZipExportClick}
                disabled={isDownloadingZip}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 bg-[#0B0E14] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
              >
                {isDownloadingZip ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderArchive className="h-3.5 w-3.5 text-amber-400" />
                )}
                Tải Thư mục ảnh đã lọc (.ZIP cho CapCut)
              </button>

              {showTslJsonPreview && resolvedTslJson && (
                <pre className="max-h-36 overflow-auto rounded-lg border border-white/10 bg-[#0B0E14] p-2.5 font-mono text-[11px] text-sky-300">
                  {resolvedTslJson}
                </pre>
              )}
            </section>
          </div>

          {/* Storyboard Controls & Proceed */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-3">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 tabular-nums">
              <span>
                Số cảnh .TSL:{' '}
                <strong className="text-white">{scenes.length}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Tổng thời lượng timeline:{' '}
                <strong className="text-emerald-400">
                  {formatDurationMs(totalDurationMs)} ({(totalDurationMs / 1000).toFixed(2)}s)
                </strong>
              </span>
              {externalVoice && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-rose-300">
                    Voice ngoài: {externalVoice.fileName}
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={onProceedToPreview}
              className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap shrink-0"
            >
              Mở trình dựng Video Nền Trắng &amp; Xuất MP4
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Multi-Image Scene Cards (4-5 images per scene in exact order) */}
          <div className="space-y-4">
            {scenes.map((scene, idx) => {
              const panelIds =
                scene.image_ids && scene.image_ids.length > 0
                  ? scene.image_ids
                  : [scene.image_id];
              const hasBanned = containsBannedWords(scene.narration_text);
              const frameMode: FrameLayoutMode =
                scene.frameMode ?? defaultFrameMode;

              return (
                <article
                  key={scene.id}
                  data-testid={`scene-row-${scene.id}`}
                  className="grid gap-4 rounded-xl border border-white/10 bg-[#131822] p-4 md:grid-cols-12"
                >
                  {/* Ordered 4-5 Image Strip */}
                  <div className="md:col-span-4 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white tabular-nums">
                        Cảnh {scene.scene_id} · Chương {scene.chapterNumber}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {panelIds.length} ảnh nối tiếp
                      </span>
                    </div>

                    <div className="grid grid-cols-5 gap-1.5">
                      {panelIds.map((imgId, pIdx) => {
                        const img = imageMap.get(imgId);
                        return (
                          <div
                            key={`${scene.id}-${imgId}-${pIdx}`}
                            className="relative aspect-[3/4] overflow-hidden rounded-md border border-white/15 bg-white"
                            title={`Thứ tự ${pIdx + 1}: ${imgId}`}
                          >
                            {img ? (
                              <img
                                src={img.src}
                                alt={`Thứ tự ${pIdx + 1}`}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            ) : null}
                            <span className="absolute left-1 top-1 rounded bg-slate-900/85 px-1 text-[10px] font-mono font-bold text-white">
                              {pIdx + 1}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Editable Clean Narration Segment */}
                  <div className="md:col-span-5 space-y-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor={`narration-${scene.id}`}
                        className="block text-[11px] font-medium text-slate-400"
                      >
                        Lời kể cảnh {scene.scene_id} (tự động giữ liền mạch, không xuống dòng)
                      </label>
                      {hasBanned && (
                        <span className="text-[11px] font-medium text-rose-400">
                          Đã phát hiện từ cấm (sẽ tự lọc sạch)
                        </span>
                      )}
                    </div>
                    <textarea
                      id={`narration-${scene.id}`}
                      rows={3}
                      value={scene.narration_text}
                      onChange={(e) => {
                        const newText = e.target.value;
                        const estimatedMs = estimateVietnameseSpeechDurationMs(
                          newText,
                          voiceSettings.speed
                        );
                        onUpdateScene(scene.id, {
                          narration_text: newText,
                          audioDurationMs: estimatedMs,
                        });
                      }}
                      className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm leading-relaxed text-slate-100 focus:border-rose-500 focus:outline-none"
                    />
                  </div>

                  {/* Frame Layout Mode, Mood & Timing */}
                  <div className="md:col-span-3 flex flex-col justify-between gap-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label
                          htmlFor={`frame-mode-${scene.id}`}
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Kiểu dựng cảnh
                        </label>
                        <select
                          id={`frame-mode-${scene.id}`}
                          value={frameMode}
                          onChange={(e) =>
                            onUpdateScene(scene.id, {
                              frameMode: e.target.value as FrameLayoutMode,
                            })
                          }
                          className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-2 py-1.5 text-xs text-slate-200 focus:border-rose-500 focus:outline-none"
                        >
                          <option value="spotlight_grid">
                            Khung nhiều ô (spotlight)
                          </option>
                          <option value="vertical_cascade">
                            Ghép dọc (trên xuống)
                          </option>
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor={`mood-${scene.id}`}
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Sắc thái
                        </label>
                        <select
                          id={`mood-${scene.id}`}
                          value={scene.mood}
                          onChange={(e) =>
                            onUpdateScene(scene.id, {
                              mood: e.target.value as SceneMood,
                            })
                          }
                          className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-2 py-1.5 text-xs text-slate-200 focus:border-rose-500 focus:outline-none"
                        >
                          {MOOD_LABELS.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        {frameMode === 'vertical_cascade' ? (
                          <Layers className="h-3.5 w-3.5 text-sky-400" />
                        ) : (
                          <Film className="h-3.5 w-3.5 text-rose-400" />
                        )}
                        {frameMode === 'vertical_cascade' ? 'Ghép dọc' : 'Nhiều ô'}
                      </span>
                      <span className="font-mono font-semibold text-emerald-400">
                        {(scene.startMs / 1000).toFixed(2)}s → {(scene.endMs / 1000).toFixed(2)}s
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-white/15 bg-[#11151F] px-6 py-12 text-center space-y-2">
          <p className="text-sm text-slate-300">
            Bấm{' '}
            <strong className="text-white">
              {localAiStatus?.aiProvider === 'gemini'
                ? 'Phân tích Gemini AI → Kịch bản + .TSL'
                : 'Phân tích Local AI Vô hạn → Kịch bản + .TSL'}
            </strong>{' '}
            để đọc chữ OCR cục bộ, lập hồ sơ nhân vật và xuất đồng thời Kịch bản
            sạch + File .TSL cho {approvedImages.length} ảnh đã duyệt.
          </p>
          <p className="text-xs text-slate-400">
            Hoặc bấm <strong className="text-slate-200">Khởi tạo Kịch bản &amp; .TSL mẫu</strong>{' '}
            hay <strong className="text-slate-200">Nạp file .TSL có sẵn</strong>{' '}
            nếu bạn muốn dựng video nền trắng ngay.
          </p>
        </div>
      )}
    </div>
  );
};
