import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  Loader2,
  Power,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  AiProvider,
  LocalAiPowerMode,
  LocalAiStatusSnapshot,
  WorkspacePreferences,
} from '../types/manga';
import { pickLocalDirectory } from '../utils/projectStorage';
import { PowerModeSelector } from './PowerModeSelector';

interface StorageSettingsModalProps {
  isOpen: boolean;
  preferences: WorkspacePreferences;
  localAiStatus: LocalAiStatusSnapshot | null;
  localAiPowerMode: LocalAiPowerMode;
  onChangeLocalAiPowerMode: (mode: LocalAiPowerMode) => void;
  onReleaseVram: () => void;
  onTriggerBootstrap: (model?: string) => Promise<void>;
  onRefreshLocalAiStatus: () => void;
  onClose: () => void;
  onSavePreferences: (
    next: WorkspacePreferences,
    handle?: FileSystemDirectoryHandle
  ) => void;
}

interface ServerSettingsStatus {
  aiProvider: AiProvider;
  localAiPowerMode?: LocalAiPowerMode;
  ollamaHost: string;
  ollamaModel: string;
  ocrLanguages: string;
  hasApiKey: boolean;
  apiKeySource: 'settings_json' | 'env' | 'none';
  maskedApiKey: string;
  settingsFilePath: string;
}

const PRESET_OLLAMA_MODELS = [
  { value: 'auto', label: 'Tự chọn theo GPU/RAM (Khuyên dùng)' },
  { value: 'qwen2.5vl:7b', label: 'qwen2.5vl:7b (Vision + Tiếng Việt xuất sắc)' },
  { value: 'gemma3:4b', label: 'gemma3:4b (Nhẹ · Tương thích máy 4–8GB VRAM)' },
  { value: 'qwen2.5:7b', label: 'qwen2.5:7b (Văn phong tiếng Việt mượt + OCR)' },
  { value: 'qwen2.5:3b', label: 'qwen2.5:3b (Siêu nhẹ · Chạy mượt trên CPU)' },
];

const OCR_LANGUAGE_OPTIONS = [
  { value: 'eng+jpn+kor', label: 'Anh + Nhật + Hàn (Manga / Manhwa)' },
  { value: 'eng+jpn', label: 'Anh + Nhật (Manga)' },
  { value: 'eng+kor', label: 'Anh + Hàn (Manhwa)' },
  { value: 'chi_sim+eng', label: 'Trung Giản Thể + Anh (Manhua)' },
  { value: 'vie+eng', label: 'Tiếng Việt + Anh' },
];

export const StorageSettingsModal: React.FC<StorageSettingsModalProps> = ({
  isOpen,
  preferences,
  localAiStatus,
  localAiPowerMode,
  onChangeLocalAiPowerMode,
  onReleaseVram,
  onTriggerBootstrap,
  onRefreshLocalAiStatus,
  onClose,
  onSavePreferences,
}) => {
  const [rootPath, setRootPath] = useState(preferences.defaultRootPath);
  const [folderLabel, setFolderLabel] = useState(preferences.defaultFolderLabel);
  const [alwaysAsk, setAlwaysAsk] = useState(preferences.alwaysAskSaveLocation);
  const [pickedHandle, setPickedHandle] = useState<
    FileSystemDirectoryHandle | undefined
  >(undefined);

  const [aiProvider, setAiProvider] = useState<AiProvider>('ollama');
  const [modalPowerMode, setModalPowerMode] =
    useState<LocalAiPowerMode>(localAiPowerMode);
  const [ollamaHost, setOllamaHost] = useState('http://127.0.0.1:11434');
  const [ollamaModel, setOllamaModel] = useState('auto');
  const [ocrLanguages, setOcrLanguages] = useState('eng+jpn+kor');

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [serverStatus, setServerStatus] = useState<ServerSettingsStatus | null>(
    null
  );
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setRootPath(preferences.defaultRootPath);
    setFolderLabel(preferences.defaultFolderLabel);
    setAlwaysAsk(preferences.alwaysAskSaveLocation);
    setModalPowerMode(localAiPowerMode);
    setPickedHandle(undefined);
    setApiKeyInput('');
    setShowApiKey(false);
    setSaveError(null);

    onRefreshLocalAiStatus();
    fetch('/api/settings')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ServerSettingsStatus | null) => {
        if (!data) return;
        setServerStatus(data);
        setAiProvider(data.aiProvider === 'gemini' ? 'gemini' : 'ollama');
        if (data.localAiPowerMode) {
          setModalPowerMode(data.localAiPowerMode);
        }
        setOllamaHost(data.ollamaHost || 'http://127.0.0.1:11434');
        setOllamaModel(data.ollamaModel || 'auto');
        setOcrLanguages(data.ocrLanguages || 'eng+jpn+kor');
      })
      .catch(() => {});
  }, [isOpen, preferences, localAiPowerMode, onRefreshLocalAiStatus]);

  if (!isOpen) return null;

  const handleBrowse = async () => {
    const result = await pickLocalDirectory(rootPath);
    if (result.cancelled) return;
    if (result.resolvedPath) {
      setRootPath(result.resolvedPath);
      setFolderLabel(result.folderName || result.resolvedPath);
      setPickedHandle(result.handle);
    }
  };

  const handleClearSavedKey = async () => {
    setIsSaving(true);
    setSaveError(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearApiKey: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không thể xóa API Key.');
      }
      setServerStatus(data);
      setApiKeyInput('');
      onRefreshLocalAiStatus();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Lỗi xóa API Key.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveError(null);

    const nextRoot = rootPath.trim() || 'D:\\MangaRecapProjects';
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aiProvider,
          localAiPowerMode: modalPowerMode,
          ollamaHost: ollamaHost.trim() || 'http://127.0.0.1:11434',
          ollamaModel: ollamaModel.trim() || 'auto',
          ocrLanguages,
          ...(apiKeyInput.trim() ? { geminiApiKey: apiKeyInput.trim() } : {}),
          defaultRootPath: nextRoot,
          alwaysAskSaveLocation: alwaysAsk,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không thể lưu vào settings.json.');
      }
      setServerStatus(data);
      onRefreshLocalAiStatus();

      onSavePreferences(
        {
          ...preferences,
          localAiPowerMode: modalPowerMode,
          defaultRootPath: nextRoot,
          defaultFolderLabel: folderLabel.trim() || 'MangaRecapProjects',
          alwaysAskSaveLocation: alwaysAsk,
          hasChosenInitialFolder: true,
        },
        pickedHandle
      );
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Không thể lưu cài đặt.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const installedModels = localAiStatus?.installedModels || [];
  const mergedModelOptions = [
    ...PRESET_OLLAMA_MODELS,
    ...installedModels
      .filter((m) => !PRESET_OLLAMA_MODELS.some((p) => p.value === m))
      .map((m) => ({ value: m, label: `${m} (Đã tải sẵn)` })),
  ];

  const bootstrap = localAiStatus?.bootstrap;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="storage-settings-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-white/15 bg-[#131822] shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/10 bg-[#131822] px-6 py-4">
          <h2
            id="storage-settings-title"
            className="font-display text-lg font-semibold text-white"
          >
            Cài đặt Local AI Vô Hạn &amp; Lưu trữ Portable
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-5 p-6">
          {saveError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200"
            >
              {saveError}
            </div>
          )}

          {/* Section 1: Primary AI Engine (Local AI Unlimited vs Optional Gemini) */}
          <div className="space-y-3 rounded-xl border border-white/10 bg-[#0F131C] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                <Cpu className="h-4 w-4 text-emerald-400" />
                Động cơ AI phân tích truyện &amp; viết kịch bản
              </div>
              <span className="text-[11px] font-medium text-emerald-300">
                Mặc định Local AI Vô hạn (Không cần API Key)
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <label
                className={`cursor-pointer rounded-lg border p-3 text-xs transition-colors ${
                  aiProvider === 'ollama'
                    ? 'border-emerald-500 bg-emerald-500/10 text-white'
                    : 'border-white/10 bg-[#0B0E14] text-slate-300 hover:border-white/20'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  <input
                    type="radio"
                    name="ai-provider"
                    checked={aiProvider === 'ollama'}
                    onChange={() => setAiProvider('ollama')}
                    className="accent-emerald-500"
                  />
                  Local AI Vô Hạn (Ollama + OCR)
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Chạy 100% bằng GPU/CPU trên máy, không giới hạn số chương, miễn phí trọn đời.
                </p>
              </label>

              <label
                className={`cursor-pointer rounded-lg border p-3 text-xs transition-colors ${
                  aiProvider === 'gemini'
                    ? 'border-sky-500 bg-sky-500/10 text-white'
                    : 'border-white/10 bg-[#0B0E14] text-slate-300 hover:border-white/20'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  <input
                    type="radio"
                    name="ai-provider"
                    checked={aiProvider === 'gemini'}
                    onChange={() => setAiProvider('gemini')}
                    className="accent-sky-500"
                  />
                  Gemini API Đám mây (Tùy chọn)
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Tùy chọn phụ nếu muốn dùng API đám mây (cần nhập Gemini API Key bên dưới).
                </p>
              </label>
            </div>

            {/* Ollama Config & Portable Auto Installer */}
            <div className="space-y-3 border-t border-white/10 pt-3">
              <div className="border-t border-white/10 pt-3">
                <PowerModeSelector
                  value={modalPowerMode}
                  onChange={(mode) => {
                    setModalPowerMode(mode);
                    onChangeLocalAiPowerMode(mode);
                  }}
                  variant="full"
                  testIdPrefix="modal-power"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <span className="text-slate-300 font-medium">Trạng thái Ollama: </span>
                  {localAiStatus?.ollamaRunning ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Đang chạy ({installedModels.length} model đã sẵn sàng)
                    </span>
                  ) : localAiStatus?.ollamaInstalled ? (
                    <span className="font-medium text-amber-300">
                      Đã cài đặt nhưng chưa bật tiến trình
                    </span>
                  ) : (
                    <span className="font-medium text-amber-300">
                      Chưa phát hiện Ollama tại {localAiStatus?.ollamaHost || ollamaHost}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="modal-release-vram-btn"
                    onClick={onReleaseVram}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-600 hover:text-white"
                  >
                    <Power className="h-3 w-3" />
                    Xả VRAM ngay
                  </button>
                  <button
                    type="button"
                    onClick={onRefreshLocalAiStatus}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#0B0E14] px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Kiểm tra lại
                  </button>
                  <button
                    type="button"
                    onClick={() => onTriggerBootstrap(ollamaModel)}
                    disabled={Boolean(bootstrap?.inProgress)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {bootstrap?.inProgress ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    {bootstrap?.inProgress
                      ? 'Đang cài Ollama Portable...'
                      : 'Tải & Khởi chạy Ollama Portable'}
                  </button>
                </div>
              </div>

              {bootstrap && bootstrap.stage !== 'idle' && (
                <div
                  className={`rounded-lg border p-2.5 text-[11px] space-y-1.5 ${
                    bootstrap.stage === 'error'
                      ? 'border-rose-500/40 bg-rose-950/30 text-rose-200'
                      : 'border-emerald-500/30 bg-emerald-950/25 text-emerald-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 tabular-nums">
                    <span className="truncate">{bootstrap.message}</span>
                    <span className="font-mono font-semibold shrink-0">
                      {bootstrap.percent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded bg-black/40 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        bootstrap.stage === 'error'
                          ? 'bg-rose-500'
                          : 'bg-emerald-400'
                      }`}
                      style={{ width: `${Math.max(3, bootstrap.percent)}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="ollama-host-input"
                    className="block text-[11px] text-slate-400 mb-1"
                  >
                    Địa chỉ Ollama Host
                  </label>
                  <input
                    id="ollama-host-input"
                    type="text"
                    value={ollamaHost}
                    onChange={(e) => setOllamaHost(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0E14] px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="ollama-model-select"
                    className="block text-[11px] text-slate-400 mb-1"
                  >
                    Model Local AI (Gợi ý: {localAiStatus?.recommendedModel || 'qwen2.5vl:7b'})
                  </label>
                  <select
                    id="ollama-model-select"
                    value={ollamaModel}
                    onChange={(e) => setOllamaModel(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0E14] px-2.5 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  >
                    {mergedModelOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="ocr-languages-select"
                    className="block text-[11px] text-slate-400 mb-1"
                  >
                    Ngôn ngữ OCR Offline
                  </label>
                  <select
                    id="ocr-languages-select"
                    value={ocrLanguages}
                    onChange={(e) => setOcrLanguages(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0E14] px-2.5 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  >
                    {OCR_LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Portable Isolation Verification */}
          <div className="space-y-2 rounded-xl border border-white/10 bg-[#0F131C] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <HardDrive className="h-4 w-4 text-amber-400" />
              Thư mục Portable đang khóa 100% trong thư mục App (Không ghi ổ C)
            </div>
            <div className="grid gap-1.5 font-mono text-[11px] text-slate-300">
              <div className="truncate" title={localAiStatus?.portableEnv?.OLLAMA_MODELS}>
                <span className="text-slate-500">OLLAMA_MODELS = </span>
                {localAiStatus?.portableEnv?.OLLAMA_MODELS || './runtime/models'}
              </div>
              <div className="truncate" title={localAiStatus?.portableEnv?.PLAYWRIGHT_BROWSERS_PATH}>
                <span className="text-slate-500">PLAYWRIGHT_BROWSERS_PATH = </span>
                {localAiStatus?.portableEnv?.PLAYWRIGHT_BROWSERS_PATH || './runtime/browsers'}
              </div>
              <div className="truncate" title={localAiStatus?.portableEnv?.TESSDATA_PREFIX}>
                <span className="text-slate-500">TESSDATA_PREFIX = </span>
                {localAiStatus?.portableEnv?.TESSDATA_PREFIX || './runtime/tessdata'}
              </div>
              <div className="truncate" title={localAiStatus?.portableEnv?.TEMP}>
                <span className="text-slate-500">TEMP / CACHE = </span>
                {localAiStatus?.portableEnv?.TEMP || './runtime/temp'}
              </div>
            </div>
          </div>

          {/* Section 3: Optional Gemini API Key */}
          <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#0F131C] p-4">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="gemini-api-key-input"
                className="inline-flex items-center gap-2 text-xs font-semibold text-white"
              >
                <KeyRound className="h-4 w-4 text-slate-400" />
                Gemini API Key (Tùy chọn — Không bắt buộc)
              </label>

              {serverStatus?.hasApiKey ? (
                <span className="text-[11px] font-medium text-emerald-400">
                  {serverStatus.apiKeySource === 'settings_json'
                    ? `Đã lưu: ${serverStatus.maskedApiKey}`
                    : `Từ hệ thống (${serverStatus.maskedApiKey})`}
                </span>
              ) : (
                <span className="text-[11px] text-slate-400">
                  Không bắt buộc khi dùng Local AI
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  id="gemini-api-key-input"
                  type={showApiKey ? 'text' : 'password'}
                  autoComplete="off"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={
                    serverStatus?.hasApiKey
                      ? 'Nhập Key mới để thay thế (để trống nếu giữ nguyên)'
                      : 'Tùy chọn: Dán Gemini API Key nếu muốn dùng chế độ đám mây'
                  }
                  className="w-full rounded-lg border border-white/15 bg-[#0B0E14] py-2 pl-3.5 pr-10 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((prev) => !prev)}
                  aria-label={showApiKey ? 'Ẩn API Key' : 'Hiện API Key'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-white"
                >
                  {showApiKey ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              {serverStatus?.apiKeySource === 'settings_json' && (
                <button
                  type="button"
                  onClick={handleClearSavedKey}
                  disabled={isSaving}
                  aria-label="Xóa API Key đã lưu"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#151B26] px-3 py-2 text-xs text-slate-300 hover:border-rose-500/40 hover:text-rose-300 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Xóa Key
                </button>
              )}
            </div>

            <p className="text-[11px] leading-relaxed text-slate-400">
              Mọi thiết lập được lưu cục bộ tại{' '}
              <span className="font-mono text-slate-300 break-all">
                {serverStatus?.settingsFilePath || './runtime/data/settings.json'}
              </span>
              .
            </p>
          </div>

          {/* Section 4: Default Local Workspace Directory */}
          <div className="space-y-2">
            <label
              htmlFor="default-root-dir"
              className="block text-xs font-medium text-slate-300"
            >
              Đường dẫn thư mục gốc lưu dự án trên máy tính
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="default-root-dir"
                type="text"
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                className="flex-1 rounded-lg border border-white/15 bg-[#0B0E14] px-3.5 py-2 font-mono text-xs text-slate-200 focus:border-rose-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleBrowse}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 bg-[#19202E] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#232D40] whitespace-nowrap shrink-0"
              >
                <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
                Chọn thư mục...
              </button>
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-[#0F131C] p-3.5 select-none">
            <input
              type="checkbox"
              checked={alwaysAsk}
              onChange={(e) => setAlwaysAsk(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#0B0E14] accent-rose-600"
            />
            <span className="space-y-0.5 text-xs">
              <span className="block font-medium text-slate-200">
                Luôn luôn hỏi nơi lưu khi tạo dự án mới
              </span>
              <span className="block text-[11px] text-slate-400">
                Khi tắt, các dự án mới tự động tạo thư mục con bên trong đường dẫn gốc trên.
              </span>
            </span>
          </label>

          <div className="sticky bottom-0 z-10 flex items-center justify-end gap-3 border-t border-white/10 bg-[#131822] px-6 py-3.5 -mx-6 -mb-6 rounded-b-xl">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/5"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-lg bg-rose-600 px-5 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              {isSaving ? 'Đang lưu...' : 'Lưu cài đặt'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
