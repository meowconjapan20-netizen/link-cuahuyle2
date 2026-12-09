import React, { useState } from 'react';
import {
  BookOpen,
  Check,
  Edit2,
  FolderCog,
  FolderOpen,
  Plus,
  Trash2,
} from 'lucide-react';
import { ProjectWorkspace, WorkspacePreferences } from '../types/manga';
import { filterApprovedImages } from '../utils/mangaPipeline';

interface ProjectsDashboardProps {
  projects: ProjectWorkspace[];
  preferences: WorkspacePreferences;
  onOpenCreateModal: () => void;
  onOpenStorageSettings: () => void;
  onOpenProject: (projectId: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDeleteProject: (projectId: string) => void;
  onCreateDemoProject: () => void;
}

export const ProjectsDashboard: React.FC<ProjectsDashboardProps> = ({
  projects,
  preferences,
  onOpenCreateModal,
  onOpenStorageSettings,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onCreateDemoProject,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const startRename = (project: ProjectWorkspace) => {
    setEditingId(project.id);
    setDraftName(project.name);
  };

  const commitRename = (projectId: string) => {
    if (draftName.trim()) {
      onRenameProject(projectId, draftName.trim());
    }
    setEditingId(null);
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 px-4 py-8 sm:px-6">
      {/* Header row */}
      <div className="flex flex-col gap-4 border-b border-white/10 pb-6 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl space-y-2">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white md:text-3xl">
            Trình Quản Lý Dự Án Truyện Tranh
          </h1>
          <p className="text-sm leading-relaxed text-slate-400">
            Mỗi bộ Manga / Manhwa được lưu thành một không gian làm việc độc lập với danh sách chương, ảnh đã lọc, kịch bản và file xuất riêng biệt.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-400">
            <span>
              Thư mục gốc mặc định:{' '}
              <strong className="font-mono text-slate-200">
                {preferences.defaultRootPath}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Chế độ lưu:{' '}
              <strong className="text-slate-200">
                {preferences.alwaysAskSaveLocation
                  ? 'Luôn hỏi nơi lưu'
                  : preferences.hasChosenInitialFolder
                    ? 'Tự động lưu vào thư mục gốc'
                    : 'Hỏi ở dự án đầu tiên'}
              </strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenStorageSettings}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#151B26] px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-[#1E2636] whitespace-nowrap shrink-0"
          >
            <FolderCog className="h-4 w-4 text-slate-300" />
            Cài đặt (Local AI &amp; Lưu trữ)
          </button>

          <button
            type="button"
            onClick={onCreateDemoProject}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#151B26] px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-[#1E2636] whitespace-nowrap shrink-0"
          >
            <BookOpen className="h-4 w-4 text-slate-300" />
            Tạo dự án mẫu (Demo)
          </button>

          <button
            type="button"
            onClick={onOpenCreateModal}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Tạo Dự Án Mới
          </button>
        </div>
      </div>

      {/* Projects Grid */}
      {projects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/15 bg-[#11151F] px-6 py-16 text-center space-y-4">
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-semibold text-white">
              Chưa có dự án nào trong thư viện
            </h2>
            <p className="mx-auto max-w-md text-sm text-slate-400">
              Tạo dự án mới cho bộ truyện bạn muốn làm video recap để lưu tách biệt toàn bộ chương, ảnh đã duyệt và kịch bản.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenCreateModal}
              className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              <Plus className="h-4 w-4" />
              Tạo Dự Án Mới
            </button>
            <button
              type="button"
              onClick={onCreateDemoProject}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#151B26] px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-[#1E2636]"
            >
              <BookOpen className="h-4 w-4" />
              Dùng bộ truyện mẫu (2 chương)
            </button>
          </div>
        </div>
      ) : (
        <div
          data-testid="projects-grid"
          className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
        >
          {projects.map((project, idx) => {
            const approvedImages = filterApprovedImages(project.images);
            const coverImg = approvedImages[0]?.src || project.images[0]?.src;
            const isEditing = editingId === project.id;
            const updatedLabel = new Date(project.updatedAt).toLocaleDateString(
              'vi-VN'
            );

            return (
              <article
                key={project.id}
                data-testid={`project-card-${project.id}`}
                className="flex flex-col justify-between overflow-hidden rounded-xl border border-white/12 bg-[#131822] transition-colors hover:border-white/25"
              >
                <div className="p-5 space-y-4">
                  <div className="flex items-start gap-3.5">
                    <div className="h-20 w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0B0E14] flex items-center justify-center">
                      {coverImg ? (
                        <img
                          src={coverImg}
                          alt={project.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <FolderOpen className="h-6 w-6 text-slate-500" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-[11px] font-medium text-slate-400 tabular-nums">
                        Dự án {idx + 1} · Cập nhật {updatedLabel}
                      </div>

                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            aria-label="Tên dự án mới"
                            value={draftName}
                            onChange={(e) => setDraftName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(project.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            className="w-full rounded border border-rose-500 bg-[#0B0E14] px-2 py-1 text-sm text-white focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => commitRename(project.id)}
                            aria-label="Lưu tên dự án"
                            className="rounded bg-rose-600 p-1.5 text-white hover:bg-rose-500"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <h2 className="font-display text-base font-semibold text-white truncate">
                          {project.name}
                        </h2>
                      )}

                      <p
                        title={project.fullPath}
                        className="truncate font-mono text-[11px] text-slate-400"
                      >
                        {project.fullPath}
                      </p>
                    </div>
                  </div>

                  {/* Unboxed clean metadata row */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-white/8 pt-3 text-xs text-slate-400 tabular-nums">
                    <span>
                      <strong className="text-slate-200">
                        {project.chapters.length}
                      </strong>{' '}
                      chương
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      <strong className="text-slate-200">
                        {approvedImages.length}
                      </strong>
                      /{project.images.length} ảnh duyệt
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      <strong className="text-slate-200">
                        {project.scenes.length}
                      </strong>{' '}
                      cảnh kịch bản
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-white/8 bg-[#0E121A] px-4 py-3">
                  <button
                    type="button"
                    onClick={() => onOpenProject(project.id)}
                    className="flex-1 rounded-lg bg-rose-600/90 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
                  >
                    Mở dự án
                  </button>

                  <button
                    type="button"
                    onClick={() => startRename(project)}
                    aria-label={`Đổi tên ${project.name}`}
                    className="rounded-lg border border-white/10 bg-[#151B26] p-2 text-slate-300 hover:bg-white/10"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteProject(project.id)}
                    aria-label={`Xóa ${project.name}`}
                    className="rounded-lg border border-white/10 bg-[#151B26] p-2 text-slate-400 hover:border-rose-500/40 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
