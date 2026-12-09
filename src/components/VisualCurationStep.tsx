import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  Maximize2,
  Square,
  X,
} from 'lucide-react';
import { ChapterInput, MangaImage } from '../types/manga';

interface VisualCurationStepProps {
  chapters: ChapterInput[];
  images: MangaImage[];
  onToggleImage: (imageId: string) => void;
  onSelectAllInChapter: (chapterId: string | 'all', checked: boolean) => void;
  onExcludeSuspectedAds: () => void;
  onProceedToScript: () => void;
}

export const VisualCurationStep: React.FC<VisualCurationStepProps> = ({
  chapters,
  images,
  onToggleImage,
  onSelectAllInChapter,
  onExcludeSuspectedAds,
  onProceedToScript,
}) => {
  const [selectedChapterTab, setSelectedChapterTab] = useState<string>('all');
  const [lightboxImage, setLightboxImage] = useState<MangaImage | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxImage(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const visibleImages = useMemo(() => {
    if (selectedChapterTab === 'all') return images;
    return images.filter((img) => img.chapterId === selectedChapterTab);
  }, [images, selectedChapterTab]);

  const approvedCount = useMemo(
    () => images.filter((img) => img.checked).length,
    [images]
  );
  const excludedCount = images.length - approvedCount;
  const suspectedAdCount = useMemo(
    () => images.filter((img) => img.isSuspectedAd && img.checked).length,
    [images]
  );

  if (images.length === 0) {
    return (
      <div className="mx-auto max-w-[1160px] px-6 py-16 text-center">
        <h2 className="font-display text-xl font-semibold text-white">
          Chưa có ảnh nào được tải về
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Hãy quay lại Bước 1 để nhập liên kết chương truyện hoặc nạp bộ truyện mẫu để bắt đầu kiểm duyệt.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-8">
      <div className="flex flex-col gap-4 border-b border-white/10 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl font-semibold text-white">
            Kiểm duyệt & Lọc ảnh thủ công
          </h1>
          <p className="text-sm text-slate-400">
            Click trực tiếp vào ảnh hoặc ô Checkbox để loại bỏ ảnh quảng cáo, banner nhóm dịch, credit cuối chương. Ảnh bị bỏ chọn sẽ chuyển sang nhãn <strong className="text-slate-200">Đã loại bỏ</strong> và tuyệt đối không gửi tới AI hay đưa vào video.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-400 tabular-nums">
            <span>
              Tổng cộng: <strong className="text-slate-200">{images.length} ảnh</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Giữ lại đưa vào video:{' '}
              <strong className="text-emerald-400">{approvedCount} ảnh</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Đã loại bỏ:{' '}
              <strong className="text-rose-400">{excludedCount} ảnh</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {suspectedAdCount > 0 && (
            <button
              type="button"
              onClick={onExcludeSuspectedAds}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/25 whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Bỏ chọn {suspectedAdCount} ảnh nghi quảng cáo
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectAllInChapter(selectedChapterTab, true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#151B26] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2636] whitespace-nowrap shrink-0"
          >
            <CheckSquare className="h-3.5 w-3.5" />
            Chọn tất cả
          </button>
          <button
            type="button"
            onClick={() => onSelectAllInChapter(selectedChapterTab, false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#151B26] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2636] whitespace-nowrap shrink-0"
          >
            <Square className="h-3.5 w-3.5" />
            Bỏ chọn tất cả
          </button>

          <button
            type="button"
            onClick={onProceedToScript}
            disabled={approvedCount === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 whitespace-nowrap shrink-0"
          >
            Phân tích {approvedCount} ảnh bằng AI
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Chapter Filter Tabs */}
      <div
        role="tablist"
        aria-label="Lọc theo chương"
        className="flex flex-wrap items-center gap-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={selectedChapterTab === 'all'}
          onClick={() => setSelectedChapterTab('all')}
          className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            selectedChapterTab === 'all'
              ? 'bg-rose-600 text-white'
              : 'bg-[#151B26] text-slate-400 hover:text-slate-200'
          }`}
        >
          Tất cả ({images.length})
        </button>

        {chapters.map((ch) => {
          const count = images.filter((i) => i.chapterId === ch.id).length;
          if (count === 0) return null;
          const active = selectedChapterTab === ch.id;
          return (
            <button
              key={ch.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedChapterTab(ch.id)}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#151B26] text-slate-400 hover:text-slate-200'
              }`}
            >
              Chương {ch.chapterNumber} ({count})
            </button>
          );
        })}
      </div>

      {/* Thumbnail Grid */}
      <div
        data-testid="curation-grid"
        className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5"
      >
        {visibleImages.map((img) => {
          const isChecked = img.checked;
          return (
            <div
              key={img.id}
              data-testid={`curation-card-${img.id}`}
              data-checked={String(isChecked)}
              className={`group relative flex flex-col overflow-hidden rounded-xl border transition-all ${
                isChecked
                  ? 'border-white/15 bg-[#131822] hover:border-rose-500/60'
                  : 'border-rose-500/35 bg-[#0D1017]'
              }`}
            >
              {/* Top Controls Overlay */}
              <div className="flex items-center justify-between gap-2 border-b border-white/8 px-3 py-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-200 select-none">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => onToggleImage(img.id)}
                    aria-label={`Chọn ảnh Chương ${img.chapterNumber} Trang ${img.pageIndex + 1}`}
                    className="h-5 w-5 cursor-pointer rounded border-slate-600 bg-[#0B0E14] accent-rose-600"
                  />
                  <span className="tabular-nums">
                    C{img.chapterNumber} · T{img.pageIndex + 1}
                  </span>
                </label>

                <button
                  type="button"
                  onClick={() => setLightboxImage(img)}
                  aria-label={`Xem ảnh phóng to Chương ${img.chapterNumber} Trang ${img.pageIndex + 1}`}
                  className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Direct Clickable Image Body */}
              <button
                type="button"
                onClick={() => onToggleImage(img.id)}
                aria-label={`${isChecked ? 'Bỏ chọn' : 'Chọn lại'} Chương ${img.chapterNumber} Trang ${img.pageIndex + 1}`}
                className="relative aspect-[3/4] w-full overflow-hidden bg-[#080A0F] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rose-500"
              >
                <img
                  src={img.src}
                  alt={`Chương ${img.chapterNumber} trang ${img.pageIndex + 1}`}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className={`h-full w-full object-cover transition-all duration-200 ${
                    isChecked
                      ? 'opacity-100 group-hover:scale-[1.02]'
                      : 'opacity-25 grayscale'
                  }`}
                />

                {!isChecked && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/55 p-3 text-center">
                    <span className="rounded-md border border-rose-500/60 bg-rose-950/90 px-3 py-1.5 text-xs font-semibold text-rose-200">
                      Đã loại bỏ
                    </span>
                    <span className="mt-1.5 text-[11px] text-slate-300">
                      Click để khôi phục
                    </span>
                  </div>
                )}

                {isChecked && img.isSuspectedAd && (
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent p-2.5">
                    <p className="text-[11px] font-medium text-amber-300">
                      {img.adReason || 'Nghi vấn quảng cáo / credit'}
                    </p>
                  </div>
                )}
              </button>

              {/* Footer metadata (zero-pill unboxed text) */}
              <div className="flex items-center justify-between gap-2 px-3 py-2 text-[11px] text-slate-400 tabular-nums">
                <span className="truncate">
                  {img.width}×{img.height}px
                </span>
                <span>{img.height / img.width >= 1.32 ? 'Dọc Webtoon' : 'Ngang/Vuông'}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Lightbox Modal */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh phóng to"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative flex max-h-[92vh] max-w-4xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#111622]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <span className="text-sm font-medium text-white tabular-nums">
                Chương {lightboxImage.chapterNumber} · Trang {lightboxImage.pageIndex + 1} ({lightboxImage.width}×{lightboxImage.height}px)
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onToggleImage(lightboxImage.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    images.find((i) => i.id === lightboxImage.id)?.checked
                      ? 'bg-rose-600/20 text-rose-300 border border-rose-500/40'
                      : 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40'
                  }`}
                >
                  {images.find((i) => i.id === lightboxImage.id)?.checked
                    ? 'Loại bỏ ảnh này'
                    : 'Giữ lại ảnh này'}
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  aria-label="Đóng xem phóng to"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="overflow-auto p-4 text-center">
              <img
                src={lightboxImage.src}
                alt={`Phóng to Chương ${lightboxImage.chapterNumber} Trang ${lightboxImage.pageIndex + 1}`}
                referrerPolicy="no-referrer"
                className="mx-auto max-h-[78vh] w-auto rounded object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
