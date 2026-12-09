import React from 'react';
import { StudioStep } from '../types/manga';

interface StudioHeaderProps {
  activeStep: StudioStep;
  hasActiveProject: boolean;
  hasScenes: boolean;
  onSelectStep: (step: StudioStep) => void;
  onOpenCreateProject: () => void;
  onOpenStorageSettings: () => void;
  onQuickExport: () => void;
}

const PROJECT_NAV_ITEMS: Array<{ step: StudioStep; label: string }> = [
  { step: StudioStep.PROJECTS, label: 'Dự án' },
  { step: StudioStep.CRAWLER, label: '1. Nhập chương' },
  { step: StudioStep.CURATION, label: '2. Kiểm duyệt' },
  { step: StudioStep.SCRIPT_VOICE, label: '3. Kịch bản & .TSL' },
  { step: StudioStep.PREVIEW_EXPORT, label: '4. Dựng & Xuất' },
];

export const StudioHeader: React.FC<StudioHeaderProps> = ({
  activeStep,
  hasActiveProject,
  hasScenes,
  onSelectStep,
  onOpenCreateProject,
  onOpenStorageSettings,
  onQuickExport,
}) => {
  return (
    <header className="md:sticky md:top-0 z-30 border-b border-white/10 bg-[#0B0E14]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-2.5 md:gap-8 md:px-6 md:py-3.5">
        <button
          type="button"
          onClick={() => onSelectStep(StudioStep.PROJECTS)}
          className="font-display text-left text-base sm:text-lg font-semibold tracking-tight text-white truncate max-w-[200px] sm:max-w-none whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded"
        >
          Manga Auto-Recap Studio
        </button>

        {hasActiveProject && activeStep !== StudioStep.PROJECTS ? (
          <nav
            aria-label="Quy trình dựng video"
            className="hidden md:flex items-center gap-6 overflow-x-auto"
          >
            {PROJECT_NAV_ITEMS.map((item) => {
              const isActive = activeStep === item.step;
              return (
                <button
                  key={item.step}
                  type="button"
                  onClick={() => onSelectStep(item.step)}
                  className={`relative py-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded ${
                    isActive
                      ? 'text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-3.5 h-0.5 bg-rose-500"
                    />
                  )}
                </button>
              );
            })}
          </nav>
        ) : (
          <nav
            aria-label="Quản lý không gian dự án"
            className="hidden md:flex items-center gap-6"
          >
            <button
              type="button"
              onClick={() => onSelectStep(StudioStep.PROJECTS)}
              className="relative py-1.5 text-sm font-medium text-white whitespace-nowrap shrink-0"
            >
              Danh sách dự án
              <span
                aria-hidden="true"
                className="absolute inset-x-0 -bottom-3.5 h-0.5 bg-rose-500"
              />
            </button>
            <button
              type="button"
              onClick={onOpenStorageSettings}
              className="py-1.5 text-sm font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0"
            >
              Cài đặt (Local AI &amp; Lưu trữ)
            </button>
          </nav>
        )}

        <div className="flex items-center gap-2 shrink-0">
          {hasActiveProject && activeStep !== StudioStep.PROJECTS ? (
            <>
              <button
                type="button"
                onClick={onOpenStorageSettings}
                aria-label="Mở Cài đặt Local AI và Thư mục"
                className="rounded-lg border border-white/15 bg-[#151B26] px-2.5 py-1.5 sm:px-3 sm:py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1E2636] whitespace-nowrap shrink-0"
              >
                Cài đặt
              </button>
              <button
                type="button"
                onClick={onQuickExport}
                disabled={!hasScenes}
                className="rounded-lg bg-rose-600 px-3 py-1.5 sm:px-4 sm:py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              >
                Xuất Video 1080p
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onOpenCreateProject}
              className="rounded-lg bg-rose-600 px-3 py-1.5 sm:px-4 sm:py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              + Tạo Dự Án Mới
            </button>
          )}
        </div>
      </div>

      {/* Mobile step switcher when inside a project */}
      {hasActiveProject && activeStep !== StudioStep.PROJECTS && (
        <nav
          aria-label="Điều hướng di động"
          className="flex md:hidden items-center gap-2 overflow-x-auto border-t border-white/5 px-3 py-1.5"
        >
          {PROJECT_NAV_ITEMS.map((item) => {
            const isActive = activeStep === item.step;
            return (
              <button
                key={item.step}
                type="button"
                onClick={() => onSelectStep(item.step)}
                className={`text-xs font-medium whitespace-nowrap shrink-0 px-2.5 py-1 rounded ${
                  isActive
                    ? 'bg-rose-600/20 text-rose-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      )}
    </header>
  );
};
