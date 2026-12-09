import React, { useEffect, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { WorkspacePreferences } from '../types/manga';
import {
  joinProjectPath,
  slugifyWindowsFolderName,
} from '../utils/mangaPipeline';
import { pickLocalDirectory } from '../utils/projectStorage';

interface CreateProjectModalProps {
  isOpen: boolean;
  preferences: WorkspacePreferences;
  onClose: () => void;
  onCreateProject: (params: {
    name: string;
    rootPath: string;
    alwaysAskSaveLocation: boolean;
    pickedHandle?: FileSystemDirectoryHandle;
    pickedFolderLabel?: string;
  }) => void;
}

export const CreateProjectModal: React.FC<CreateProjectModalProps> = ({
  isOpen,
  preferences,
  onClose,
  onCreateProject,
}) => {
  const [name, setName] = useState('');
  const [rootPath, setRootPath] = useState(preferences.defaultRootPath);
  const [alwaysAsk, setAlwaysAsk] = useState(preferences.alwaysAskSaveLocation);
  const [pickedHandle, setPickedHandle] = useState<
    FileSystemDirectoryHandle | undefined
  >(undefined);
  const [pickedLabel, setPickedLabel] = useState(preferences.defaultFolderLabel);
  const [hasPickedThisSession, setHasPickedThisSession] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setName('');
      setRootPath(preferences.defaultRootPath);
      setAlwaysAsk(preferences.alwaysAskSaveLocation);
      setPickedHandle(undefined);
      setPickedLabel(preferences.defaultFolderLabel);
      setHasPickedThisSession(false);
      setError('');
    }
  }, [isOpen, preferences]);

  if (!isOpen) return null;

  const folderSlug = slugifyWindowsFolderName(name || 'Ten-Bo-Truyen-Moi');
  const resolvedFullPath = joinProjectPath(rootPath, folderSlug);
  const needsExplicitPick =
    !preferences.hasChosenInitialFolder || preferences.alwaysAskSaveLocation;

  const handleBrowseFolder = async () => {
    const result = await pickLocalDirectory(rootPath);
    if (result.cancelled) return;
    if (result.resolvedPath) {
      setRootPath(result.resolvedPath);
      setPickedLabel(result.folderName || result.resolvedPath);
      setPickedHandle(result.handle);
      setHasPickedThisSession(true);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Vui lòng nhập tên dự án / tên bộ truyện.');
      return;
    }
    if (!rootPath.trim()) {
      setError('Vui lòng chọn hoặc nhập thư mục lưu dự án.');
      return;
    }
    onCreateProject({
      name: trimmed,
      rootPath: rootPath.trim(),
      alwaysAskSaveLocation: alwaysAsk,
      pickedHandle,
      pickedFolderLabel: pickedLabel,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-project-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-xl rounded-xl border border-white/15 bg-[#131822] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <h2
            id="create-project-title"
            className="font-display text-lg font-semibold text-white"
          >
            Tạo Dự Án Mới
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại tạo dự án"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-6">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="new-project-name"
              className="block text-xs font-medium text-slate-300"
            >
              1. Tên dự án / Tên bộ truyện
            </label>
            <input
              id="new-project-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError('');
              }}
              placeholder="Ví dụ: Đồ Đệ Của Ta Đều Là Đại Phản Phái"
              className="w-full rounded-lg border border-white/15 bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
            />
            <p className="text-[11px] text-slate-400">
              Tên thư mục tự động chuẩn hóa Windows:{' '}
              <span className="font-mono text-slate-200">{folderSlug}</span>
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="new-project-root-path"
                className="block text-xs font-medium text-slate-300"
              >
                2. Nơi lưu trữ trên máy tính
              </label>
              {!needsExplicitPick && !hasPickedThisSession && (
                <span className="text-[11px] text-emerald-400">
                  Tự động dùng thư mục gốc mặc định
                </span>
              )}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="new-project-root-path"
                type="text"
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                placeholder="D:\MangaRecapProjects"
                className="flex-1 rounded-lg border border-white/15 bg-[#0B0E14] px-3.5 py-2 font-mono text-xs text-slate-200 focus:border-rose-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleBrowseFolder}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 bg-[#19202E] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#232D40] whitespace-nowrap shrink-0"
              >
                <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
                Chọn thư mục lưu...
              </button>
            </div>

            <div className="rounded-lg border border-white/8 bg-[#0B0E14] px-3 py-2 text-[11px] text-slate-400">
              Đường dẫn lưu dự án:{' '}
              <span className="font-mono text-slate-200 break-all">
                {resolvedFullPath}
              </span>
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
                Nếu bỏ tích, từ dự án sau ứng dụng sẽ tự động lưu thẳng vào bên trong thư mục gốc đã chọn mà không hỏi lại.
              </span>
            </span>
          </label>

          <div className="flex items-center justify-end gap-3 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/15 bg-transparent px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/5"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="rounded-lg bg-rose-600 px-5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
            >
              Tạo & Mở Dự Án
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
