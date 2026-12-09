import React from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Download,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import { ChapterInput } from '../types/manga';

interface ChapterCrawlerStepProps {
  projectName: string;
  projectPath: string;
  chapters: ChapterInput[];
  isCrawling: boolean;
  crawlError: string | null;
  onBackToProjects: () => void;
  onUpdateChapter: (id: string, patch: Partial<ChapterInput>) => void;
  onAddChapter: () => void;
  onRemoveChapter: (id: string) => void;
  onMoveChapter: (index: number, direction: -1 | 1) => void;
  onAutoSortChapters: () => void;
  onStartCrawl: () => void;
  onLoadDemoIntoProject: () => void;
}

export const ChapterCrawlerStep: React.FC<ChapterCrawlerStepProps> = ({
  projectName,
  projectPath,
  chapters,
  isCrawling,
  crawlError,
  onBackToProjects,
  onUpdateChapter,
  onAddChapter,
  onRemoveChapter,
  onMoveChapter,
  onAutoSortChapters,
  onStartCrawl,
  onLoadDemoIntoProject,
}) => {
  return (
    <div className="mx-auto max-w-[1160px] space-y-8 px-4 py-8 sm:px-6">
      <div className="flex flex-col gap-4 border-b border-white/10 pb-6 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl space-y-2">
          <button
            type="button"
            onClick={onBackToProjects}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay lại Trình Quản Lý Dự Án
          </button>

          <h1 className="font-display text-2xl font-semibold tracking-tight text-white md:text-3xl">
            {projectName}
          </h1>
          <p className="text-sm leading-relaxed text-slate-400">
            Bộ cào lai 2 lớp tự động lấy ảnh từ cả trang tĩnh (<span className="font-mono text-slate-300">hinettruyen</span>) lẫn trang tải động JavaScript (<span className="font-mono text-slate-300">manwa.vn</span>) bằng cuộn trang tự động & phiên cookie trình duyệt ẩn.
          </p>
          <p className="font-mono text-[11px] text-slate-400 break-all">
            Thư mục lưu dự án: {projectPath} (tự tải ảnh thật vào{' '}
            <span className="text-slate-300">images/Chuong-1/trang_001.jpg</span>)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onLoadDemoIntoProject}
            disabled={isCrawling}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#151B26] px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:bg-[#1C2433] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <BookOpen className="h-4 w-4 text-slate-300" />
            Nạp dữ liệu mẫu vào dự án
          </button>
          <button
            type="button"
            onClick={onAutoSortChapters}
            disabled={isCrawling || chapters.length < 2}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#151B26] px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:bg-[#1C2433] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <ArrowUpDown className="h-4 w-4 text-slate-300" />
            Sắp xếp theo số chương
          </button>
        </div>
      </div>

      {crawlError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-sm text-rose-200"
        >
          {crawlError}
        </div>
      )}

      <div className="space-y-4">
        {chapters.map((chapter, index) => (
          <div
            key={chapter.id}
            data-testid={`chapter-row-${index + 1}`}
            className="rounded-xl border border-white/10 bg-[#131822] p-4 transition-colors hover:border-white/20"
          >
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
              <div className="flex items-center gap-3 lg:w-56 shrink-0">
                <span className="font-mono text-sm font-semibold text-rose-400 tabular-nums w-20 shrink-0">
                  Chương {chapter.chapterNumber}
                </span>
                <input
                  type="text"
                  aria-label={`Tiêu đề chương ${index + 1}`}
                  value={chapter.title}
                  onChange={(e) =>
                    onUpdateChapter(chapter.id, { title: e.target.value })
                  }
                  placeholder={`Chương ${index + 1}`}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                />
              </div>

              <div className="flex-1">
                <label className="sr-only" htmlFor={`url-${chapter.id}`}>
                  Liên kết chương {index + 1}
                </label>
                <input
                  id={`url-${chapter.id}`}
                  type="url"
                  value={chapter.url}
                  onChange={(e) =>
                    onUpdateChapter(chapter.id, { url: e.target.value })
                  }
                  placeholder="https://manwa.vn/can-than-bi-mong-ma-an-mat-p2857-chapter1"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3.5 py-2.5 font-mono text-sm text-slate-100 placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2 lg:justify-end shrink-0">
                <div className="flex items-center gap-2 text-xs text-slate-400 mr-2">
                  <span>
                    {chapter.status === 'done'
                      ? chapter.crawlerLayer === 'headless_browser'
                        ? 'Xong (Trình duyệt động)'
                        : 'Xong (HTML nhanh)'
                      : chapter.status === 'crawling'
                        ? 'Đang quét...'
                        : chapter.status === 'error'
                          ? 'Lỗi tải'
                          : 'Chờ quét'}
                  </span>
                </div>

                <button
                  type="button"
                  aria-label={`Di chuyển Chương ${chapter.chapterNumber} lên`}
                  onClick={() => onMoveChapter(index, -1)}
                  disabled={index === 0 || isCrawling}
                  className="rounded-lg border border-white/10 bg-[#0B0E14] p-2 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Di chuyển Chương ${chapter.chapterNumber} xuống`}
                  onClick={() => onMoveChapter(index, 1)}
                  disabled={index === chapters.length - 1 || isCrawling}
                  className="rounded-lg border border-white/10 bg-[#0B0E14] p-2 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Xóa Chương ${chapter.chapterNumber}`}
                  onClick={() => onRemoveChapter(chapter.id)}
                  disabled={chapters.length <= 1 || isCrawling}
                  className="rounded-lg border border-white/10 bg-[#0B0E14] p-2 text-slate-400 hover:border-rose-500/40 hover:text-rose-400 disabled:opacity-35"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {chapter.errorMessage && (
              <p className="mt-2 text-xs text-rose-400">{chapter.errorMessage}</p>
            )}
          </div>
        ))}

        <div className="flex flex-col gap-4 pt-2 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={onAddChapter}
            disabled={isCrawling}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-dashed border-rose-500/50 bg-rose-500/10 px-5 py-3 text-sm font-semibold text-rose-300 transition-colors hover:border-rose-400 hover:bg-rose-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Thêm chương tiếp theo (Chương {chapters.length + 1})
          </button>

          <button
            type="button"
            onClick={onStartCrawl}
            disabled={isCrawling || chapters.every((c) => !c.url.trim())}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 whitespace-nowrap shrink-0"
          >
            {isCrawling ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Đang quét 2 lớp & tải ảnh...
              </>
            ) : (
              <>
                <Download className="h-4 w-4" />
                Quét & Tải ảnh các chương
              </>
            )}
          </button>
        </div>
      </div>

      <div className="grid gap-6 border-t border-white/10 pt-6 md:grid-cols-3 text-sm">
        <div>
          <h2 className="font-medium text-slate-200">Lớp 1: HTML Nhanh</h2>
          <p className="mt-1 text-slate-400">
            Quét trực tiếp các thuộc tính <span className="font-mono text-slate-300">data-src, data-sv1, data-sv2</span> với đầy đủ header trình duyệt và lọc icon dưới 300×300px.
          </p>
        </div>
        <div>
          <h2 className="font-medium text-slate-200">Lớp 2: Trình duyệt ẩn Auto-Scroll</h2>
          <p className="mt-1 text-slate-400">
            Tự động kích hoạt khi gặp <span className="font-mono text-slate-300">mw-reader</span> hoặc ảnh <span className="font-mono text-slate-300">placeholder.png</span>, cuộn mượt 600px/bước để tải đủ 100% ảnh thật.
          </p>
        </div>
        <div>
          <h2 className="font-medium text-slate-200">Đóng gói riêng theo Dự án</h2>
          <p className="mt-1 text-slate-400">
            Ảnh, kịch bản và thứ tự chương được lưu độc lập trong thư mục dự án, không bị lẫn khi tạo hoặc chuyển sang bộ truyện khác.
          </p>
        </div>
      </div>
    </div>
  );
};
