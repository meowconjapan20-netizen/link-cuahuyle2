import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Download,
  FileCode2,
  FileJson,
  FileText,
  Film,
  FolderArchive,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import {
  ExternalVoiceTrack,
  FrameLayoutMode,
  HardwareEncoderType,
  HardwareGuardrailState,
  MangaImage,
  PerformanceMode,
  RecapScene,
  RenderControlState,
  TslDocument,
  VideoAspectRatio,
} from '../types/manga';
import {
  ChunkedImageCache,
  buildHardwareFfmpegArgs,
  filterApprovedImages,
  formatDurationMs,
  getPerformanceGuardrailConfig,
} from '../utils/mangaPipeline';
import {
  WhitePanelInput,
  drawWhiteSpotlightGridFrame,
  drawWhiteVerticalCascadeFrame,
} from '../utils/motionEngine';
import {
  buildCleanScriptText,
  computeSpotlightGridSlots,
  getCanvasDimensionsForAspectRatio,
  resolveActiveSubBeatAtTime,
} from '../utils/tslPipeline';

interface MotionPreviewStepProps {
  projectName: string;
  projectFolderSlug: string;
  images: MangaImage[];
  scenes: RecapScene[];
  tslDocument?: TslDocument;
  cleanScriptText?: string;
  externalVoice?: ExternalVoiceTrack;
  hasUploadedAudioFile: boolean;
  isSyncingVoice: boolean;
  aspectRatio: VideoAspectRatio;
  defaultFrameMode: FrameLayoutMode;
  guardrail: HardwareGuardrailState;
  onUpdateVideoLayout: (patch: {
    aspectRatio?: VideoAspectRatio;
    defaultFrameMode?: FrameLayoutMode;
  }) => void;
  onUploadExternalVoice: (file: File) => Promise<void>;
  onSyncExternalVoiceWithGemini: () => Promise<void>;
  onClearExternalVoice: () => void;
  onImportTslFile: (file: File) => Promise<void>;
  onDownloadFilteredImagesZip: () => Promise<void>;
  onChangePerformanceMode: (mode: PerformanceMode) => void;
  onUpdateGuardrail: (patch: Partial<HardwareGuardrailState>) => void;
}

const PERFORMANCE_MODES: Array<{
  mode: PerformanceMode;
  title: string;
  subtitle: string;
}> = [
  {
    mode: PerformanceMode.AUTO,
    title: 'Tự động (Khuyên dùng)',
    subtitle: 'Tự nhận diện GPU (NVIDIA / AMD / Intel / CPU) & cân bằng nhiệt độ',
  },
  {
    mode: PerformanceMode.SAFE_LOW_VRAM,
    title: 'An toàn / Tiết kiệm VRAM (RTX 3050 4GB / Laptop mỏng)',
    subtitle: 'Giữ bộ đệm gọn · Nghỉ 250ms giữa mỗi cảnh render để máy luôn mát',
  },
  {
    mode: PerformanceMode.MAX_BOOST,
    title: 'Tăng tốc tối đa (RTX 3060 / 3070 trở lên)',
    subtitle: 'Tăng tốc xuất video nhanh hơn nhưng vẫn khóa trần tài nguyên chống quá tải',
  },
];

const ENCODER_LABELS: Record<HardwareEncoderType, string> = {
  [HardwareEncoderType.NVENC]: 'NVIDIA NVENC (h264_nvenc · Từ RTX 3050+)',
  [HardwareEncoderType.AMF]: 'AMD Radeon Hardware (h264_amf)',
  [HardwareEncoderType.QSV]: 'Intel Arc / Iris Xe (h264_qsv)',
  [HardwareEncoderType.CPU_X264]: 'CPU Software Fallback (libx264)',
};

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.includes(',') ? result.split(',').pop() || '' : result);
    };
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu video đã dựng.'));
    reader.readAsDataURL(blob);
  });
}

export const MotionPreviewStep: React.FC<MotionPreviewStepProps> = ({
  projectName,
  projectFolderSlug,
  images,
  scenes,
  tslDocument,
  cleanScriptText,
  externalVoice,
  hasUploadedAudioFile,
  isSyncingVoice,
  aspectRatio,
  defaultFrameMode,
  guardrail,
  onUpdateVideoLayout,
  onUploadExternalVoice,
  onSyncExternalVoiceWithGemini,
  onClearExternalVoice,
  onImportTslFile,
  onDownloadFilteredImagesZip,
  onChangePerformanceMode,
  onUpdateGuardrail,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const voiceUploadInputRef = useRef<HTMLInputElement | null>(null);
  const tslImportInputRef = useRef<HTMLInputElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [exportedVideoUrl, setExportedVideoUrl] = useState<string | null>(null);
  const [exportedVideoExt, setExportedVideoExt] = useState<'mp4' | 'webm'>('mp4');
  const [exportStatus, setExportStatus] = useState<string>('');
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);

  const canvasDims = useMemo(
    () => getCanvasDimensionsForAspectRatio(aspectRatio),
    [aspectRatio]
  );

  const perfConfig = useMemo(
    () => getPerformanceGuardrailConfig(guardrail.performanceMode),
    [guardrail.performanceMode]
  );

  const effectiveCacheCapacity = useMemo(
    () => Math.max(6, perfConfig.maxCachedImages * 2),
    [perfConfig.maxCachedImages]
  );

  const ffmpegCommandPreview = useMemo(() => {
    const args = buildHardwareFfmpegArgs(
      guardrail.detectedEncoder,
      guardrail.performanceMode,
      `${projectFolderSlug || 'manga-recap'}-white-bg.mp4`
    );
    return `ffmpeg ${args.join(' ')}`;
  }, [guardrail.detectedEncoder, guardrail.performanceMode, projectFolderSlug]);

  const playStateRef = useRef({
    isPlaying: false,
    currentTimeMs: 0,
    lastFrameTs: 0,
  });

  const exportControlRef = useRef<{
    state: RenderControlState;
    abortRequested: boolean;
  }>({
    state: guardrail.renderState,
    abortRequested: false,
  });

  useEffect(() => {
    exportControlRef.current.state = guardrail.renderState;
    if (guardrail.renderState === RenderControlState.ABORTED) {
      exportControlRef.current.abortRequested = true;
    }
  }, [guardrail.renderState]);

  const imageCacheRef = useRef<ChunkedImageCache<HTMLImageElement> | null>(
    null
  );
  if (!imageCacheRef.current) {
    imageCacheRef.current = new ChunkedImageCache<HTMLImageElement>(
      effectiveCacheCapacity,
      (_evictedKey, evictedImg) => {
        evictedImg.src = '';
      }
    );
  }

  useEffect(() => {
    imageCacheRef.current?.clear();
    imageCacheRef.current = new ChunkedImageCache<HTMLImageElement>(
      effectiveCacheCapacity,
      (_evictedKey, evictedImg) => {
        evictedImg.src = '';
      }
    );
    onUpdateGuardrail({ activeCachedImages: 0 });
  }, [effectiveCacheCapacity, onUpdateGuardrail]);

  const loadingPromisesRef = useRef<Map<string, Promise<HTMLImageElement | null>>>(
    new Map()
  );

  const approvedImages = useMemo(() => filterApprovedImages(images), [images]);
  const imageMap = useMemo(
    () => new Map(approvedImages.map((img) => [img.id, img])),
    [approvedImages]
  );

  const totalDurationMs = useMemo(
    () => scenes.reduce((sum, s) => sum + s.durationMs, 0),
    [scenes]
  );

  const activeSceneIndex = useMemo(() => {
    if (scenes.length === 0) return 0;
    const idx = scenes.findIndex(
      (s) => currentTimeMs >= s.startMs && currentTimeMs < s.endMs
    );
    return idx >= 0 ? idx : scenes.length - 1;
  }, [scenes, currentTimeMs]);

  const activeScene = scenes[activeSceneIndex];

  const activeBeatInfo = useMemo(() => {
    if (!activeScene) {
      return { activeIndex: 0, activeImageId: '', localProgress: 0 };
    }
    const panelIds =
      activeScene.image_ids && activeScene.image_ids.length > 0
        ? activeScene.image_ids
        : [activeScene.image_id];
    return resolveActiveSubBeatAtTime(
      activeScene.subBeats,
      panelIds,
      activeScene.startMs,
      activeScene.durationMs,
      currentTimeMs
    );
  }, [activeScene, currentTimeMs]);

  const activeCaptionText = useMemo(() => {
    if (!activeScene) return '';
    const beat = activeScene.subBeats?.[activeBeatInfo.activeIndex];
    return beat?.cue_text || activeScene.narration_text;
  }, [activeScene, activeBeatInfo.activeIndex]);

  const externalAudioElRef = useRef<HTMLAudioElement | null>(null);

  const stopLiveAudio = useCallback(() => {
    if (externalAudioElRef.current) {
      externalAudioElRef.current.pause();
    }
  }, []);

  const loadImageWithWindow = useCallback(
    async (imageId: string): Promise<HTMLImageElement | null> => {
      const cache = imageCacheRef.current!;
      const cached = cache.get(imageId);
      if (cached) return cached;

      const existingPromise = loadingPromisesRef.current.get(imageId);
      if (existingPromise) return existingPromise;

      const meta = imageMap.get(imageId);
      if (!meta) return null;

      const p = new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.referrerPolicy = 'no-referrer';
        img.onload = () => {
          cache.set(imageId, img);
          onUpdateGuardrail({ activeCachedImages: cache.size });
          loadingPromisesRef.current.delete(imageId);
          resolve(img);
        };
        img.onerror = () => {
          loadingPromisesRef.current.delete(imageId);
          resolve(null);
        };
        img.src = meta.src;
      });

      loadingPromisesRef.current.set(imageId, p);
      return p;
    },
    [imageMap, onUpdateGuardrail]
  );

  useEffect(() => {
    if (!activeScene) return;
    const panelIds =
      activeScene.image_ids && activeScene.image_ids.length > 0
        ? activeScene.image_ids
        : [activeScene.image_id];
    panelIds.forEach((id) => {
      loadImageWithWindow(id);
    });
  }, [activeScene, loadImageWithWindow]);

  const renderTimelineFrameAt = useCallback(
    async (
      ctx: CanvasRenderingContext2D,
      timeMs: number,
      width: number,
      height: number
    ) => {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      if (scenes.length === 0) return;

      const idx = scenes.findIndex(
        (s) => timeMs >= s.startMs && timeMs < s.endMs
      );
      const safeIdx = idx >= 0 ? idx : scenes.length - 1;
      const scene = scenes[safeIdx];
      const panelIds =
        scene.image_ids && scene.image_ids.length > 0
          ? scene.image_ids
          : [scene.image_id];

      const loadedImgs = await Promise.all(
        panelIds.map((id) => loadImageWithWindow(id))
      );

      const panels: WhitePanelInput[] = panelIds.map((id, pIdx) => {
        const img = loadedImgs[pIdx];
        const meta = imageMap.get(id);
        return {
          imageId: id,
          img,
          imgWidth: img?.naturalWidth || meta?.width || 800,
          imgHeight: img?.naturalHeight || meta?.height || 1200,
        };
      });

      const beat = resolveActiveSubBeatAtTime(
        scene.subBeats,
        panelIds,
        scene.startMs,
        scene.durationMs,
        timeMs
      );

      const mode: FrameLayoutMode = scene.frameMode ?? defaultFrameMode;
      if (mode === 'vertical_cascade') {
        drawWhiteVerticalCascadeFrame(
          ctx,
          panels,
          beat.activeIndex,
          beat.localProgress,
          width,
          height
        );
      } else {
        const slots = computeSpotlightGridSlots(panels.length, width, height);
        drawWhiteSpotlightGridFrame(
          ctx,
          panels,
          slots,
          beat.activeIndex,
          beat.localProgress,
          width,
          height
        );
      }

      const prevScene = safeIdx > 0 ? scenes[safeIdx - 1] : null;
      const elapsedInScene = Math.max(0, timeMs - scene.startMs);
      const isChapterBoundary =
        safeIdx === 0 ||
        (prevScene && prevScene.chapterNumber !== scene.chapterNumber);
      if (isChapterBoundary && elapsedInScene < 1500) {
        const cardAlpha =
          elapsedInScene < 250
            ? elapsedInScene / 250
            : elapsedInScene > 1150
              ? (1500 - elapsedInScene) / 350
              : 1;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, cardAlpha));
        ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
        ctx.fillRect(48, 36, 360, 56);
        ctx.fillStyle = '#E11D48';
        ctx.fillRect(48, 36, 5, 56);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(`Chương ${scene.chapterNumber}`, 72, 72);
        ctx.restore();
      }
    },
    [scenes, loadImageWithWindow, imageMap, defaultFrameMode]
  );

  // Sync external audio playback during live preview
  useEffect(() => {
    if (!isPlaying || isMuted) return;
    if (!externalVoice?.objectUrl) return;

    if (!externalAudioElRef.current) {
      externalAudioElRef.current = new Audio(externalVoice.objectUrl);
    }
    const audio = externalAudioElRef.current;
    if (audio.src !== externalVoice.objectUrl) {
      audio.src = externalVoice.objectUrl;
    }
    const targetSec = playStateRef.current.currentTimeMs / 1000;
    if (Math.abs(audio.currentTime - targetSec) > 0.25) {
      audio.currentTime = targetSec;
    }
    if (audio.paused) {
      audio.play().catch(() => {});
    }
  }, [isPlaying, isMuted, externalVoice?.objectUrl]);

  useEffect(() => {
    playStateRef.current.isPlaying = isPlaying;
    playStateRef.current.currentTimeMs = currentTimeMs;
  }, [isPlaying, currentTimeMs]);

  useEffect(() => {
    if (isPlaying) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderTimelineFrameAt(ctx, currentTimeMs, canvasDims.width, canvasDims.height);
  }, [isPlaying, currentTimeMs, scenes, canvasDims.width, canvasDims.height, renderTimelineFrameAt]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let active = true;
    let lastDrawTs = 0;
    playStateRef.current.lastFrameTs = performance.now();

    const tick = async (now: number) => {
      if (!active) return;

      const delta = Math.min(100, now - playStateRef.current.lastFrameTs);
      playStateRef.current.lastFrameTs = now;

      let nextTime = playStateRef.current.currentTimeMs + delta;
      if (
        externalVoice?.objectUrl &&
        externalAudioElRef.current &&
        !externalAudioElRef.current.paused
      ) {
        nextTime = Math.round(externalAudioElRef.current.currentTime * 1000);
      }

      if (nextTime >= totalDurationMs) {
        playStateRef.current.currentTimeMs = totalDurationMs;
        playStateRef.current.isPlaying = false;
        setCurrentTimeMs(totalDurationMs);
        setIsPlaying(false);
        stopLiveAudio();
        return;
      }

      playStateRef.current.currentTimeMs = nextTime;
      setCurrentTimeMs(nextTime);

      if (now - lastDrawTs >= 32) {
        lastDrawTs = now;
        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            await renderTimelineFrameAt(
              ctx,
              nextTime,
              canvasDims.width,
              canvasDims.height
            );
          }
        }
      }

      if (active) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [
    isPlaying,
    totalDurationMs,
    canvasDims.width,
    canvasDims.height,
    externalVoice?.objectUrl,
    renderTimelineFrameAt,
    stopLiveAudio,
  ]);

  useEffect(() => {
    const cache = imageCacheRef.current;
    return () => {
      stopLiveAudio();
      cache?.clear();
    };
  }, [stopLiveAudio]);

  const handleTogglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      stopLiveAudio();
    } else {
      if (currentTimeMs >= totalDurationMs) {
        setCurrentTimeMs(0);
        playStateRef.current.currentTimeMs = 0;
        if (externalAudioElRef.current) {
          externalAudioElRef.current.currentTime = 0;
        }
      }
      setIsPlaying(true);
    }
  };

  const handleJumpScene = (delta: number) => {
    if (scenes.length === 0) return;
    stopLiveAudio();
    const targetIdx = Math.max(
      0,
      Math.min(scenes.length - 1, activeSceneIndex + delta)
    );
    const t = scenes[targetIdx].startMs;
    setCurrentTimeMs(t);
    playStateRef.current.currentTimeMs = t;
    if (externalAudioElRef.current) {
      externalAudioElRef.current.currentTime = t / 1000;
    }
  };

  const handleExportVideoMp4 = async () => {
    const canvas = canvasRef.current;
    if (!canvas || scenes.length === 0) return;

    setIsPlaying(false);
    stopLiveAudio();
    if (exportedVideoUrl) {
      URL.revokeObjectURL(exportedVideoUrl);
      setExportedVideoUrl(null);
    }

    const exportStartedAt = Date.now();
    exportControlRef.current = {
      state: RenderControlState.RUNNING,
      abortRequested: false,
    };
    onUpdateGuardrail({
      renderState: RenderControlState.RUNNING,
      stepIndex: 3,
      totalSteps: 3,
      elapsedMs: 0,
      progressPercent: 0,
      statusText: 'Đang dựng video nền trắng #FFFFFF theo đúng thứ tự ảnh...',
    });
    setExportStatus('Đang dựng khung hình nền trắng #FFFFFF...');

    let exportAudioCtx: AudioContext | null = null;
    let exportAudioEl: HTMLAudioElement | null = null;
    const hasAudio = Boolean(externalVoice?.objectUrl);

    try {
      const videoStream = canvas.captureStream(30);
      const combinedTracks = [...videoStream.getVideoTracks()];

      if (externalVoice?.objectUrl) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          exportAudioCtx = new AudioCtx();
          exportAudioEl = new Audio(externalVoice.objectUrl);
          const source = exportAudioCtx.createMediaElementSource(exportAudioEl);
          const dest = exportAudioCtx.createMediaStreamDestination();
          source.connect(dest);
          const audioTrack = dest.stream.getAudioTracks()[0];
          if (audioTrack) {
            combinedTracks.push(audioTrack);
          }
        }
      }

      const mixedStream = new MediaStream(combinedTracks);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
          ? 'video/webm;codecs=vp9'
          : 'video/webm';

      const recorder = new MediaRecorder(mixedStream, {
        mimeType,
        videoBitsPerSecond: perfConfig.videoBitsPerSecond,
      });

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      const recordingDone = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: mimeType }));
        };
      });

      recorder.start(250);
      if (exportAudioEl) {
        exportAudioEl.currentTime = 0;
        await exportAudioEl.play().catch(() => {});
      }

      const ctx = canvas.getContext('2d')!;
      const frameStepMs = 1000 / 30;

      for (let sIdx = 0; sIdx < scenes.length; sIdx++) {
        const scene = scenes[sIdx];
        for (let t = scene.startMs; t < scene.endMs; t += frameStepMs) {
          if (
            exportControlRef.current.abortRequested ||
            exportControlRef.current.state === RenderControlState.ABORTED
          ) {
            recorder.stop();
            exportAudioEl?.pause();
            onUpdateGuardrail({
              renderState: RenderControlState.ABORTED,
              elapsedMs: Date.now() - exportStartedAt,
              statusText: 'Đã hủy dựng video & giải phóng RAM',
            });
            setExportStatus('Đã hủy xuất video.');
            return;
          }

          while (exportControlRef.current.state === RenderControlState.PAUSED) {
            exportAudioEl?.pause();
            await new Promise((r) => setTimeout(r, 150));
            if (exportControlRef.current.abortRequested) break;
          }

          if (exportAudioEl && exportAudioEl.paused) {
            exportAudioEl.currentTime = t / 1000;
            exportAudioEl.play().catch(() => {});
          }

          await renderTimelineFrameAt(ctx, t, canvasDims.width, canvasDims.height);
          setCurrentTimeMs(t);
          await new Promise((r) => setTimeout(r, 16));
        }

        const pct = Math.round(((sIdx + 1) / scenes.length) * 85);
        onUpdateGuardrail({
          stepIndex: 3,
          totalSteps: 3,
          elapsedMs: Date.now() - exportStartedAt,
          progressPercent: pct,
          statusText: `Đang dựng cảnh ${sIdx + 1}/${scenes.length} (Nghỉ nhiệt ${perfConfig.thermalRestMs}ms)`,
        });
        setExportStatus(
          `Đã dựng cảnh ${sIdx + 1}/${scenes.length} (${pct}%)...`
        );
        await new Promise((r) => setTimeout(r, perfConfig.thermalRestMs));
      }

      exportAudioEl?.pause();
      recorder.stop();
      const webmBlob = await recordingDone;

      // Convert cleanly to MP4 via server FFmpeg for CapCut compatibility
      setExportStatus('Đang đóng gói chuẩn MP4 (H.264 / AAC) bằng FFmpeg...');
      onUpdateGuardrail({
        stepIndex: 3,
        totalSteps: 3,
        elapsedMs: Date.now() - exportStartedAt,
        progressPercent: 92,
        statusText: 'Đang đóng gói MP4 chuẩn CapCut bằng FFmpeg...',
      });

      try {
        const videoBase64 = await blobToBase64(webmBlob);
        const mp4Res = await fetch('/api/video/convert-mp4', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ videoBase64, hasAudio }),
        });

        if (mp4Res.ok) {
          const mp4Blob = await mp4Res.blob();
          const url = URL.createObjectURL(mp4Blob);
          setExportedVideoUrl(url);
          setExportedVideoExt('mp4');
          setExportStatus(
            'Hoàn tất xuất Video Nền Trắng (.MP4) — sẵn sàng tải về hoặc đưa vào CapCut.'
          );
          onUpdateGuardrail({
            renderState: RenderControlState.COMPLETED,
            stepIndex: 3,
            totalSteps: 3,
            elapsedMs: Date.now() - exportStartedAt,
            progressPercent: 100,
            statusText: 'Xuất Video MP4 hoàn tất',
          });
          return;
        }
      } catch {
        // Fallback to WebM below if MP4 conversion failed
      }

      const fallbackUrl = URL.createObjectURL(webmBlob);
      setExportedVideoUrl(fallbackUrl);
      setExportedVideoExt('webm');
      setExportStatus('Hoàn tất xuất video nền trắng (WebM).');
      onUpdateGuardrail({
        renderState: RenderControlState.COMPLETED,
        stepIndex: 3,
        totalSteps: 3,
        elapsedMs: Date.now() - exportStartedAt,
        progressPercent: 100,
        statusText: 'Xuất video hoàn tất',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi xuất video';
      setExportStatus(msg);
      onUpdateGuardrail({
        renderState: RenderControlState.ERROR,
        elapsedMs: Date.now() - exportStartedAt,
        statusText: msg,
      });
    } finally {
      exportAudioEl?.pause();
      exportAudioCtx?.close().catch(() => {});
    }
  };

  const handleDownloadTsl = () => {
    if (!tslDocument) return;
    const blob = new Blob([JSON.stringify(tslDocument, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${projectFolderSlug || 'manga'}.tsl`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCleanScript = () => {
    const text =
      cleanScriptText ||
      (tslDocument ? buildCleanScriptText(tslDocument.scenes) : '') ||
      buildCleanScriptText(
        scenes.map((s) => ({ text_segment: s.narration_text }))
      );
    if (!text) return;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kich-ban-sach-${projectFolderSlug || 'manga'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadHardwareManifest = () => {
    const manifest = {
      app: 'Manga Auto-Recap Studio',
      projectName,
      projectFolderSlug,
      backgroundColor: '#FFFFFF',
      aspectRatio,
      detectedEncoder: guardrail.detectedEncoder,
      performanceMode: guardrail.performanceMode,
      externalVoice: externalVoice
        ? {
            fileName: externalVoice.fileName,
            durationMs: externalVoice.durationMs,
            aiAligned: externalVoice.aiAligned,
          }
        : null,
      ffmpegArgs: buildHardwareFfmpegArgs(
        guardrail.detectedEncoder,
        guardrail.performanceMode,
        'output/video_recap_white.mp4'
      ),
      tsl: tslDocument,
      scenes: scenes.map((s) => ({
        scene_id: s.scene_id,
        image_ids: s.image_ids,
        layout_mode: s.frameMode || defaultFrameMode,
        subBeats: s.subBeats,
        durationMs: s.durationMs,
        startMs: s.startMs,
        endMs: s.endMs,
      })),
    };

    const blob = new Blob([JSON.stringify(manifest, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${projectFolderSlug || 'recap'}-manifest.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (scenes.length === 0) {
    return (
      <div className="mx-auto max-w-[1160px] px-6 py-16 text-center space-y-4">
        <h2 className="font-display text-xl font-semibold text-white">
          Chưa có kịch bản phân cảnh &amp; .TSL nào để dựng video
        </h2>
        <p className="text-sm text-slate-400">
          Hoàn tất Bước 3 hoặc nạp trực tiếp file .TSL có sẵn để mở trình dựng
          video nền trắng.
        </p>
        <input
          ref={tslImportInputRef}
          type="file"
          accept=".tsl,.json,application/json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await onImportTslFile(file);
          }}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => tslImportInputRef.current?.click()}
          className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
        >
          <Upload className="h-4 w-4" />
          Nạp file .TSL có sẵn
        </button>
      </div>
    );
  }

  const panelIds =
    activeScene?.image_ids && activeScene.image_ids.length > 0
      ? activeScene.image_ids
      : activeScene
        ? [activeScene.image_id]
        : [];

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      <div className="grid gap-6 lg:gap-8 lg:grid-cols-12">
        {/* Left: Live White-Background Multi-Panel Preview Player */}
        <div className="min-w-0 lg:col-span-8 space-y-4">
          <div className="relative overflow-hidden rounded-xl border border-white/20 bg-white shadow-xl">
            <canvas
              ref={canvasRef}
              width={canvasDims.width}
              height={canvasDims.height}
              data-testid="motion-preview-canvas"
              data-playing={String(isPlaying)}
              data-aspect={aspectRatio}
              style={{ aspectRatio: `${canvasDims.width} / ${canvasDims.height}` }}
              className="w-full block bg-white"
            />

            {activeScene && activeCaptionText && (
              <div className="pointer-events-none absolute inset-x-0 bottom-2 sm:bottom-2.5 flex justify-center px-3 sm:px-6">
                <div className="max-w-3xl rounded-lg bg-slate-950/90 px-3 py-1 sm:px-3.5 sm:py-1.5 text-center text-[11px] sm:text-xs font-medium leading-snug text-white shadow-lg">
                  <span className="line-clamp-2">{activeCaptionText}</span>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-white/10 bg-[#131822] p-4 space-y-3">
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs text-slate-300 tabular-nums w-16">
                {formatDurationMs(currentTimeMs)}
              </span>
              <input
                type="range"
                aria-label="Thanh tua thời gian video"
                min={0}
                max={Math.max(100, totalDurationMs)}
                step={50}
                value={currentTimeMs}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  setCurrentTimeMs(val);
                  playStateRef.current.currentTimeMs = val;
                  if (externalAudioElRef.current) {
                    externalAudioElRef.current.currentTime = val / 1000;
                  }
                }}
                className="flex-1 accent-rose-500"
              />
              <span className="font-mono text-xs text-slate-400 tabular-nums w-16 text-right">
                {formatDurationMs(totalDurationMs)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleJumpScene(-1)}
                  aria-label="Cảnh trước"
                  className="rounded-lg border border-white/10 bg-[#0B0E14] p-2 text-slate-300 hover:bg-white/10"
                >
                  <SkipBack className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap shrink-0"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-4 w-4 fill-current" />
                      Tạm dừng
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      Phát xem trước
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleJumpScene(1)}
                  aria-label="Cảnh tiếp theo"
                  className="rounded-lg border border-white/10 bg-[#0B0E14] p-2 text-slate-300 hover:bg-white/10"
                >
                  <SkipForward className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    stopLiveAudio();
                    setIsPlaying(false);
                    setCurrentTimeMs(0);
                    playStateRef.current.currentTimeMs = 0;
                    if (externalAudioElRef.current) {
                      externalAudioElRef.current.currentTime = 0;
                    }
                  }}
                  aria-label="Quay lại đầu video"
                  className="rounded-lg border border-white/10 bg-[#0B0E14] p-2 text-slate-300 hover:bg-white/10"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-400">
                {activeScene && (
                  <span className="tabular-nums">
                    Cảnh <strong className="text-white">{activeSceneIndex + 1}/{scenes.length}</strong> · Ảnh{' '}
                    <strong className="text-rose-400">
                      {activeBeatInfo.activeIndex + 1}/{panelIds.length}
                    </strong>{' '}
                    ({activeScene.frameMode === 'vertical_cascade' ? 'Ghép dọc' : 'Nhiều ô'})
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsMuted((prev) => {
                      if (!prev) stopLiveAudio();
                      return !prev;
                    });
                  }}
                  aria-label={isMuted ? 'Bật tiếng' : 'Tắt tiếng'}
                  className="rounded-lg border border-white/10 bg-[#0B0E14] p-2 text-slate-300 hover:bg-white/10"
                >
                  {isMuted ? (
                    <VolumeX className="h-4 w-4 text-rose-400" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right: White-Background Layout, External Voice Sync, Hardware & CapCut Exports */}
        <aside className="min-w-0 lg:col-span-4 space-y-5">
          <div className="rounded-xl border border-white/10 bg-[#131822] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-white">
                Khung Nền Trắng &amp; Voice ngoài
              </h2>
              <input
                ref={tslImportInputRef}
                type="file"
                accept=".tsl,.json,application/json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) await onImportTslFile(file);
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => tslImportInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#0B0E14] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap"
              >
                <Upload className="h-3 w-3" />
                Nạp .TSL
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="preview-aspect-ratio"
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  Tỉ lệ khung hình
                </label>
                <select
                  id="preview-aspect-ratio"
                  value={aspectRatio}
                  onChange={(e) =>
                    onUpdateVideoLayout({
                      aspectRatio: e.target.value as VideoAspectRatio,
                    })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-100 focus:border-rose-500 focus:outline-none"
                >
                  <option value="16:9">16:9 (1920×1080)</option>
                  <option value="4:3">4:3 (1440×1080)</option>
                  <option value="21:9">21:9 (2560×1080)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="preview-frame-mode"
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  Kiểu dựng cảnh
                </label>
                <select
                  id="preview-frame-mode"
                  value={defaultFrameMode}
                  onChange={(e) =>
                    onUpdateVideoLayout({
                      defaultFrameMode: e.target.value as FrameLayoutMode,
                    })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-100 focus:border-rose-500 focus:outline-none"
                >
                  <option value="spotlight_grid">Kiểu 2: Nhiều ô</option>
                  <option value="vertical_cascade">Kiểu 1: Ghép dọc</option>
                </select>
              </div>
            </div>

            <input
              ref={voiceUploadInputRef}
              type="file"
              accept=".mp3,.wav,.m4a,.ogg,audio/*"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) await onUploadExternalVoice(file);
              }}
              className="hidden"
            />

            <div className="rounded-lg border border-white/10 bg-[#0B0E14] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 text-xs">
                  <div className="font-medium text-slate-200 truncate">
                    {externalVoice
                      ? `Voice: ${externalVoice.fileName}`
                      : 'Chưa nạp file Voice ngoài'}
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {externalVoice
                      ? `${formatDurationMs(externalVoice.durationMs)} · ${
                          externalVoice.aiAligned ? 'Đã khớp nhịp đọc' : 'Chia tỷ lệ audio'
                        }`
                      : 'Nạp .mp3 / .wav / .m4a / .ogg để tự căn khớp nhịp ảnh (Offline FFmpeg)'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => voiceUploadInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/20"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {externalVoice ? 'Đổi' : 'Nạp Voice'}
                  </button>
                  {externalVoice && (
                    <button
                      type="button"
                      onClick={onClearExternalVoice}
                      aria-label="Gỡ file voice ngoài"
                      className="rounded-lg border border-white/10 p-1.5 text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {externalVoice && hasUploadedAudioFile && (
                <button
                  type="button"
                  onClick={onSyncExternalVoiceWithGemini}
                  disabled={isSyncingVoice}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
                >
                  {isSyncingVoice ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  Khớp nhịp Voice ngoại tuyến (FFmpeg) &amp; .TSL
                </button>
              )}
            </div>
          </div>

          {/* Hardware Performance */}
          <div className="rounded-xl border border-white/10 bg-[#131822] p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <Cpu className="h-5 w-5 text-amber-400" />
              <h2 className="font-display text-base font-semibold text-white">
                Chế độ hiệu năng &amp; Phần cứng
              </h2>
            </div>

            <div className="space-y-1 text-xs text-slate-400">
              <div>
                GPU/Phần cứng:{' '}
                <strong className="text-slate-200">{guardrail.gpuName}</strong>
              </div>
              <div>
                Bộ mã hóa FFmpeg:{' '}
                <strong className="text-emerald-400">
                  {ENCODER_LABELS[guardrail.detectedEncoder]}
                </strong>
              </div>
            </div>

            <div
              role="radiogroup"
              aria-label="Chọn chế độ hiệu năng xuất video"
              className="space-y-2"
            >
              {PERFORMANCE_MODES.map((opt) => {
                const selected = guardrail.performanceMode === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => onChangePerformanceMode(opt.mode)}
                    className={`w-full rounded-lg border px-3.5 py-2 text-left transition-colors ${
                      selected
                        ? 'border-rose-500 bg-rose-500/10 text-white'
                        : 'border-white/10 bg-[#0B0E14] text-slate-300 hover:border-white/20'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.title}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {opt.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>

            <pre className="overflow-x-auto rounded-lg border border-white/10 bg-[#0B0E14] p-2.5 font-mono text-[11px] text-emerald-300">
              {ffmpegCommandPreview}
            </pre>
          </div>

          {/* Export Outputs for Studio & CapCut */}
          <div className="rounded-xl border border-white/10 bg-[#131822] p-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <Film className="h-5 w-5 text-rose-400" />
              <h2 className="font-display text-base font-semibold text-white">
                Xuất Thành Phẩm &amp; Bộ CapCut
              </h2>
            </div>

            <button
              type="button"
              onClick={handleExportVideoMp4}
              disabled={guardrail.renderState === RenderControlState.RUNNING}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Xuất Video Nền Trắng (.MP4)
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleDownloadCleanScript}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
              >
                <FileText className="h-3.5 w-3.5" />
                Kịch bản .TXT
              </button>

              <button
                type="button"
                onClick={handleDownloadTsl}
                disabled={!tslDocument}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-40"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                File .TSL
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  setIsDownloadingZip(true);
                  try {
                    await onDownloadFilteredImagesZip();
                  } finally {
                    setIsDownloadingZip(false);
                  }
                }}
                disabled={isDownloadingZip}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 disabled:opacity-40"
              >
                {isDownloadingZip ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderArchive className="h-3.5 w-3.5" />
                )}
                Ảnh đã lọc (.ZIP)
              </button>

              <button
                type="button"
                onClick={handleDownloadHardwareManifest}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#0B0E14] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                <FileJson className="h-3.5 w-3.5" />
                Manifest .JSON
              </button>
            </div>

            {exportStatus && (
              <p className="text-xs text-slate-300 tabular-nums">{exportStatus}</p>
            )}

            {exportedVideoUrl && (
              <a
                href={exportedVideoUrl}
                download={`${projectFolderSlug || 'manga-recap'}-white-bg.${exportedVideoExt}`}
                className="block w-full rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-center text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
              >
                Tải về Video Nền Trắng (.{exportedVideoExt.toUpperCase()})
              </a>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
