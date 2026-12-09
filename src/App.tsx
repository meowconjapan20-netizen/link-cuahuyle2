import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChapterCrawlerStep } from './components/ChapterCrawlerStep';
import { CreateProjectModal } from './components/CreateProjectModal';
import { MotionPreviewStep } from './components/MotionPreviewStep';
import { ProjectsDashboard } from './components/ProjectsDashboard';
import { ResourceMonitorBar } from './components/ResourceMonitorBar';
import { ScriptVoiceStep } from './components/ScriptVoiceStep';
import { StorageSettingsModal } from './components/StorageSettingsModal';
import { StudioHeader } from './components/StudioHeader';
import { VisualCurationStep } from './components/VisualCurationStep';
import { DEMO_CHAPTERS, DEMO_IMAGES } from './data/demoManga';
import {
  ChapterInput,
  CharacterProfile,
  DraftCheckpointSummary,
  FrameLayoutMode,
  HardwareEncoderType,
  HardwareGuardrailState,
  LocalAiPowerMode,
  LocalAiStatusSnapshot,
  MangaImage,
  PerformanceMode,
  ProjectWorkspace,
  RecapScene,
  RenderControlState,
  SceneMood,
  StudioStep,
  SystemTelemetrySnapshot,
  TslDocument,
  VideoAspectRatio,
  VoiceEngine,
  VoiceSettings,
  WorkspacePreferences,
} from './types/manga';
import {
  MAX_CONCURRENT_TASKS,
  extractChapterNumber,
  filterApprovedImages,
  getPerformanceGuardrailConfig,
  joinProjectPath,
  slugifyWindowsFolderName,
  sortChaptersByNumber,
  syncSceneTimings,
} from './utils/mangaPipeline';
import {
  allocateTslTimings,
  buildCleanScriptText,
  buildTslDocument,
  computeTimeWeightFromText,
  groupImagesForTslScenes,
  normalizeAspectRatio,
  normalizeLayoutMode,
  parseAndValidateTslJson,
  sanitizeCleanScriptSegment,
  tslDocumentToRecapScenes,
} from './utils/tslPipeline';
import {
  buildNewProjectWorkspace,
  loadDefaultDirectoryHandle,
  loadSavedProjects,
  loadWorkspacePreferences,
  persistProjectToLocalDisk,
  saveDefaultDirectoryHandle,
  saveProjectsList,
  saveWorkspacePreferences,
} from './utils/projectStorage';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export default function App() {
  const [projects, setProjects] = useState<ProjectWorkspace[]>(() =>
    loadSavedProjects()
  );
  const [preferences, setPreferences] = useState<WorkspacePreferences>(() =>
    loadWorkspacePreferences()
  );
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState<StudioStep>(StudioStep.PROJECTS);
  const [defaultDirHandle, setDefaultDirHandle] =
    useState<FileSystemDirectoryHandle | null>(null);

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isStorageSettingsOpen, setIsStorageSettingsOpen] = useState(false);

  const [isCrawling, setIsCrawling] = useState(false);
  const [crawlError, setCrawlError] = useState<string | null>(null);

  const [isAnalyzingAi, setIsAnalyzingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [isSyncingVoice, setIsSyncingVoice] = useState(false);
  const [voiceSyncError, setVoiceSyncError] = useState<string | null>(null);

  const initialPerfConfig = getPerformanceGuardrailConfig(
    preferences.performanceMode
  );

  const [guardrail, setGuardrail] = useState<HardwareGuardrailState>({
    maxCachedImages: initialPerfConfig.maxCachedImages,
    activeCachedImages: 0,
    maxConcurrentTasks: MAX_CONCURRENT_TASKS,
    activeTasks: 0,
    thermalRestMs: initialPerfConfig.thermalRestMs,
    ffmpegAvailable: false,
    detectedEncoder: HardwareEncoderType.CPU_X264,
    availableEncoders: [HardwareEncoderType.CPU_X264],
    gpuName: 'Đang nhận diện GPU/CPU...',
    performanceMode: preferences.performanceMode,
    estimatedHeapMb: 0,
    renderState: RenderControlState.IDLE,
    progressPercent: 0,
    statusText: 'Sẵn sàng',
  });

  const [telemetry, setTelemetry] = useState<SystemTelemetrySnapshot | null>(
    null
  );
  const [localAiStatus, setLocalAiStatus] =
    useState<LocalAiStatusSnapshot | null>(null);
  const [localAiPowerMode, setLocalAiPowerMode] = useState<LocalAiPowerMode>(
    preferences.localAiPowerMode || 'balanced_50_50'
  );
  const [isReleasingVram, setIsReleasingVram] = useState(false);
  const [releaseVramNotice, setReleaseVramNotice] = useState<string | null>(
    null
  );
  const [draftSummary, setDraftSummary] =
    useState<DraftCheckpointSummary | null>(null);
  const [openFolderNotice, setOpenFolderNotice] = useState<string | null>(null);

  const externalVoiceFilesRef = useRef<Map<string, File>>(new Map());
  const diskSyncTimerRef = useRef<number | null>(null);
  const aiAbortControllerRef = useRef<AbortController | null>(null);
  const openFolderTimerRef = useRef<number | null>(null);
  const releaseVramTimerRef = useRef<number | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId]
  );

  const updateGuardrail = useCallback(
    (patch: Partial<HardwareGuardrailState>) => {
      setGuardrail((prev) => ({ ...prev, ...patch }));
    },
    []
  );

  const fetchLocalAiStatus = useCallback(() => {
    fetch('/api/local-ai/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: LocalAiStatusSnapshot | null) => {
        if (data) {
          setLocalAiStatus(data);
          if (data.localAiPowerMode) {
            setLocalAiPowerMode(data.localAiPowerMode);
          }
        }
      })
      .catch(() => {});
  }, []);

  const handleOpenInstallFolder = useCallback(async () => {
    try {
      const res = await fetch('/api/open-install-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: 'runtime' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        opened?: boolean;
        path?: string;
        error?: string;
      };
      if (openFolderTimerRef.current) {
        window.clearTimeout(openFolderTimerRef.current);
      }
      setOpenFolderNotice(
        res.ok && data.path
          ? `Đã mở thư mục cài đặt: ${data.path}`
          : data.error || 'Đã kích hoạt mở thư mục cài đặt ./runtime'
      );
      openFolderTimerRef.current = window.setTimeout(() => {
        setOpenFolderNotice(null);
      }, 6000);
      fetchLocalAiStatus();
    } catch {
      setOpenFolderNotice('Không thể mở thư mục cài đặt.');
    }
  }, [fetchLocalAiStatus]);

  const handleTriggerPortableBootstrap = useCallback(
    async (model?: string) => {
      try {
        await fetch('/api/local-ai/bootstrap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model }),
        });
        fetchLocalAiStatus();
      } catch {
        // ignore network error
      }
    },
    [fetchLocalAiStatus]
  );

  const fetchHardwareStatus = useCallback((mode: PerformanceMode) => {
    const perf = getPerformanceGuardrailConfig(mode);
    setGuardrail((prev) => ({
      ...prev,
      performanceMode: mode,
      maxCachedImages: perf.maxCachedImages,
      thermalRestMs: perf.thermalRestMs,
    }));

    fetch(`/api/system/hardware-status?mode=${encodeURIComponent(mode)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setGuardrail((prev) => ({
          ...prev,
          ffmpegAvailable: Boolean(data.ffmpegAvailable),
          ffmpegSource: data.ffmpegSource || prev.ffmpegSource,
          browserEngine: data.browserEngine || prev.browserEngine,
          detectedEncoder:
            (data.detectedEncoder as HardwareEncoderType) ||
            prev.detectedEncoder,
          availableEncoders: Array.isArray(data.availableEncoders)
            ? (data.availableEncoders as HardwareEncoderType[])
            : prev.availableEncoders,
          gpuName: data.gpuName || prev.gpuName,
          vramMb: typeof data.vramMb === 'number' ? data.vramMb : prev.vramMb,
          estimatedHeapMb: Number(data.nodeHeapUsedMb || 0),
          maxCachedImages: Number(data.maxCachedImages || perf.maxCachedImages),
          thermalRestMs: Number(data.thermalRestMs || perf.thermalRestMs),
        }));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadDefaultDirectoryHandle().then((handle) => {
      if (handle) setDefaultDirHandle(handle);
    });
    fetchHardwareStatus(preferences.performanceMode);
    fetchLocalAiStatus();
  }, [fetchHardwareStatus, fetchLocalAiStatus, preferences.performanceMode]);

  // Real 1-second OS Hardware & Active Job Telemetry polling
  useEffect(() => {
    let active = true;
    let inFlight = false;

    const pollTelemetry = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const res = await fetch('/api/system-telemetry');
        if (res.ok && active) {
          const snap = (await res.json()) as SystemTelemetrySnapshot;
          setTelemetry(snap);
          setGuardrail((prev) => ({
            ...prev,
            detectedEncoder: snap.detectedEncoder,
            ffmpegAvailable: snap.ffmpegAvailable,
            gpuName: snap.gpuName,
            vramMb: snap.vramTotalMb ?? prev.vramMb,
            estimatedHeapMb: snap.appRamMb,
          }));
        }
      } catch {
        // ignore transient poll hiccups
      } finally {
        inFlight = false;
      }
    };

    pollTelemetry();
    const timer = window.setInterval(pollTelemetry, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Auto-refresh Local AI resource readiness every 5s (and faster during bootstrap)
  useEffect(() => {
    const intervalMs = localAiStatus?.bootstrap?.inProgress ? 1500 : 5000;
    const timer = window.setInterval(fetchLocalAiStatus, intervalMs);
    const onFocus = () => fetchLocalAiStatus();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [localAiStatus?.bootstrap?.inProgress, fetchLocalAiStatus]);

  const fetchDraftSummary = useCallback(() => {
    if (!activeProject) {
      setDraftSummary(null);
      return;
    }
    const qs = new URLSearchParams({
      projectSlug: activeProject.folderSlug,
      rootPath: activeProject.rootPath,
    });
    fetch(`/api/ai/draft?${qs.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DraftCheckpointSummary | null) => {
        if (data) setDraftSummary(data);
      })
      .catch(() => {});
  }, [activeProject]);

  useEffect(() => {
    if (activeStep === StudioStep.SCRIPT_VOICE && activeProject) {
      fetchDraftSummary();
    }
  }, [activeStep, activeProject, fetchDraftSummary]);

  useEffect(() => {
    return () => {
      if (openFolderTimerRef.current) {
        window.clearTimeout(openFolderTimerRef.current);
      }
      if (releaseVramTimerRef.current) {
        window.clearTimeout(releaseVramTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    saveProjectsList(projects);
  }, [projects]);

  const updateActiveProject = useCallback(
    (updater: (proj: ProjectWorkspace) => ProjectWorkspace) => {
      if (!activeProjectId) return;
      setProjects((prev) =>
        prev.map((proj) => {
          if (proj.id !== activeProjectId) return proj;
          const updated: ProjectWorkspace = {
            ...updater(proj),
            updatedAt: new Date().toISOString(),
          };

          if (diskSyncTimerRef.current) {
            window.clearTimeout(diskSyncTimerRef.current);
          }
          diskSyncTimerRef.current = window.setTimeout(() => {
            persistProjectToLocalDisk(updated, defaultDirHandle);
          }, 250);

          return updated;
        })
      );
    },
    [activeProjectId, defaultDirHandle]
  );

  useEffect(() => {
    return () => {
      if (diskSyncTimerRef.current) {
        window.clearTimeout(diskSyncTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!activeProject || activeProject.scenes.length === 0) return;
    const approvedIds = new Set(
      filterApprovedImages(activeProject.images).map((i) => i.id)
    );
    const filtered = activeProject.scenes.filter((s) =>
      s.image_ids && s.image_ids.length > 0
        ? s.image_ids.some((id) => approvedIds.has(id))
        : approvedIds.has(s.image_id)
    );
    if (filtered.length !== activeProject.scenes.length) {
      updateActiveProject((proj) => ({
        ...proj,
        scenes: syncSceneTimings(filtered).scenes,
      }));
    }
  }, [activeProject, updateActiveProject]);

  const handleSelectStep = (step: StudioStep) => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
    if (step === StudioStep.PROJECTS) {
      setCrawlError(null);
      setAiError(null);
      setVoiceSyncError(null);
      setActiveStep(StudioStep.PROJECTS);
      return;
    }
    if (!activeProject) {
      setActiveStep(StudioStep.PROJECTS);
      return;
    }
    setActiveStep(step);
  };

  const handleOpenProject = (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;

    setCrawlError(null);
    setAiError(null);
    setVoiceSyncError(null);
    setIsCrawling(false);
    setIsAnalyzingAi(false);
    setIsSyncingVoice(false);

    setActiveProjectId(projectId);
    fetchHardwareStatus(target.performanceMode);
    setActiveStep(StudioStep.CRAWLER);
  };

  const handleCreateProject = async (params: {
    name: string;
    rootPath: string;
    alwaysAskSaveLocation: boolean;
    pickedHandle?: FileSystemDirectoryHandle;
    pickedFolderLabel?: string;
  }) => {
    const nextPrefs: WorkspacePreferences = {
      ...preferences,
      defaultRootPath: params.rootPath,
      defaultFolderLabel: params.pickedFolderLabel || params.rootPath,
      alwaysAskSaveLocation: params.alwaysAskSaveLocation,
      hasChosenInitialFolder: true,
    };
    setPreferences(nextPrefs);
    saveWorkspacePreferences(nextPrefs);

    if (params.pickedHandle) {
      setDefaultDirHandle(params.pickedHandle);
      await saveDefaultDirectoryHandle(params.pickedHandle);
    }

    const newProj = buildNewProjectWorkspace({
      name: params.name,
      rootPath: params.rootPath,
      performanceMode: nextPrefs.performanceMode,
    });

    setProjects((prev) => [newProj, ...prev]);
    await persistProjectToLocalDisk(
      newProj,
      params.pickedHandle || defaultDirHandle
    );

    setIsCreateModalOpen(false);
    setCrawlError(null);
    setAiError(null);
    setVoiceSyncError(null);
    setActiveProjectId(newProj.id);
    setActiveStep(StudioStep.CRAWLER);
  };

  const handleCreateDemoProject = async () => {
    const demoName = `Bóng Đêm Thức Tỉnh (Demo ${projects.length + 1})`;
    const newProj = buildNewProjectWorkspace({
      name: demoName,
      rootPath: preferences.defaultRootPath,
      performanceMode: preferences.performanceMode,
    });

    const populated: ProjectWorkspace = {
      ...newProj,
      chapters: DEMO_CHAPTERS.map((c) => ({ ...c })),
      images: DEMO_IMAGES.map((i) => ({ ...i })),
      scenes: [],
    };

    setProjects((prev) => [populated, ...prev]);
    await persistProjectToLocalDisk(populated, defaultDirHandle);

    setCrawlError(null);
    setAiError(null);
    setVoiceSyncError(null);
    setActiveProjectId(populated.id);
    setActiveStep(StudioStep.CURATION);
  };

  const handleRenameProject = (projectId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setProjects((prev) =>
      prev.map((proj) => {
        if (proj.id !== projectId) return proj;
        const folderSlug = slugifyWindowsFolderName(trimmed);
        const updated: ProjectWorkspace = {
          ...proj,
          name: trimmed,
          folderSlug,
          fullPath: joinProjectPath(proj.rootPath, folderSlug),
          updatedAt: new Date().toISOString(),
        };
        persistProjectToLocalDisk(updated, defaultDirHandle);
        return updated;
      })
    );
  };

  const handleDeleteProject = (projectId: string) => {
    externalVoiceFilesRef.current.delete(projectId);
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
      setActiveStep(StudioStep.PROJECTS);
    }
  };

  const handleSavePreferences = async (
    next: WorkspacePreferences,
    handle?: FileSystemDirectoryHandle
  ) => {
    setPreferences(next);
    saveWorkspacePreferences(next);
    if (handle) {
      setDefaultDirHandle(handle);
      await saveDefaultDirectoryHandle(handle);
    }
  };

  const handleChangePerformanceMode = (mode: PerformanceMode) => {
    const nextPrefs: WorkspacePreferences = {
      ...preferences,
      performanceMode: mode,
    };
    setPreferences(nextPrefs);
    saveWorkspacePreferences(nextPrefs);

    if (activeProject) {
      updateActiveProject((proj) => ({
        ...proj,
        performanceMode: mode,
      }));
    }
    fetchHardwareStatus(mode);
  };

  const handleChangeLocalAiPowerMode = async (mode: LocalAiPowerMode) => {
    setLocalAiPowerMode(mode);
    const mappedPerf =
      mode === 'cpu_eco'
        ? PerformanceMode.SAFE_LOW_VRAM
        : mode === 'turbo_max'
          ? PerformanceMode.MAX_BOOST
          : PerformanceMode.AUTO;

    const nextPrefs: WorkspacePreferences = {
      ...preferences,
      localAiPowerMode: mode,
      performanceMode: mappedPerf,
    };
    setPreferences(nextPrefs);
    saveWorkspacePreferences(nextPrefs);

    if (activeProject) {
      updateActiveProject((proj) => ({
        ...proj,
        performanceMode: mappedPerf,
      }));
    }
    fetchHardwareStatus(mappedPerf);

    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localAiPowerMode: mode }),
      });
      fetchLocalAiStatus();
    } catch {
      // ignore transient offline error
    }
  };

  const handleReleaseVram = async () => {
    aiAbortControllerRef.current?.abort();
    aiAbortControllerRef.current = null;
    setIsAnalyzingAi(false);
    setIsReleasingVram(true);
    try {
      const res = await fetch('/api/local-ai/release-vram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: 'Người dùng bấm Dừng & Xả VRAM ngay trên thanh trạng thái.',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
      };
      updateGuardrail({
        activeTasks: 0,
        renderState: RenderControlState.ABORTED,
        statusText: 'Đã dừng & xả sạch VRAM/CPU',
      });
      setReleaseVramNotice(
        data.message || 'Đã xả sạch VRAM/CPU về 0%.'
      );
      if (releaseVramTimerRef.current) {
        window.clearTimeout(releaseVramTimerRef.current);
      }
      releaseVramTimerRef.current = window.setTimeout(() => {
        setReleaseVramNotice(null);
      }, 5000);
      fetchLocalAiStatus();
    } catch {
      setReleaseVramNotice('Đã gửi lệnh dừng & xả VRAM.');
    } finally {
      setIsReleasingVram(false);
    }
  };

  const handleClearDraft = async () => {
    if (!activeProject) return;
    const qs = new URLSearchParams({
      projectSlug: activeProject.folderSlug,
      rootPath: activeProject.rootPath,
    });
    await fetch(`/api/ai/draft?${qs.toString()}`, {
      method: 'DELETE',
    }).catch(() => {});
    fetchDraftSummary();
  };

  const handleUpdateChapter = (id: string, patch: Partial<ChapterInput>) => {
    updateActiveProject((proj) => ({
      ...proj,
      chapters: proj.chapters.map((ch) => {
        if (ch.id !== id) return ch;
        const nextUrl = patch.url ?? ch.url;
        const detectedNum =
          patch.url !== undefined
            ? extractChapterNumber(nextUrl, ch.chapterNumber)
            : patch.chapterNumber ?? ch.chapterNumber;
        const autoTitle =
          patch.url !== undefined &&
          (ch.title === `Chương ${ch.chapterNumber}` || !ch.title.trim())
            ? `Chương ${detectedNum}`
            : patch.title ?? ch.title;

        return {
          ...ch,
          ...patch,
          chapterNumber: detectedNum,
          title: autoTitle,
        };
      }),
    }));
  };

  const handleAddChapter = () => {
    updateActiveProject((proj) => {
      const nextNum = proj.chapters.length + 1;
      return {
        ...proj,
        chapters: [
          ...proj.chapters,
          {
            id: `ch-${Date.now()}-${nextNum}`,
            url: '',
            chapterNumber: nextNum,
            title: `Chương ${nextNum}`,
            order: proj.chapters.length,
            status: 'pending',
          },
        ],
      };
    });
  };

  const handleRemoveChapter = (id: string) => {
    updateActiveProject((proj) => ({
      ...proj,
      chapters: proj.chapters
        .filter((c) => c.id !== id)
        .map((c, idx) => ({ ...c, order: idx })),
    }));
  };

  const handleMoveChapter = (index: number, direction: -1 | 1) => {
    updateActiveProject((proj) => {
      const targetIdx = index + direction;
      if (targetIdx < 0 || targetIdx >= proj.chapters.length) return proj;
      const copy = [...proj.chapters];
      const [moved] = copy.splice(index, 1);
      copy.splice(targetIdx, 0, moved);
      return {
        ...proj,
        chapters: copy.map((c, idx) => ({ ...c, order: idx })),
      };
    });
  };

  const handleAutoSortChapters = () => {
    updateActiveProject((proj) => ({
      ...proj,
      chapters: sortChaptersByNumber(proj.chapters),
    }));
  };

  const handleLoadDemoIntoProject = () => {
    setCrawlError(null);
    setAiError(null);
    setVoiceSyncError(null);
    updateActiveProject((proj) => ({
      ...proj,
      chapters: DEMO_CHAPTERS.map((c) => ({ ...c })),
      images: DEMO_IMAGES.map((i) => ({ ...i })),
      scenes: [],
    }));
    setActiveStep(StudioStep.CURATION);
  };

  const handleStartCrawl = async () => {
    if (!activeProject) return;
    const validChapters = activeProject.chapters.filter(
      (c) => c.url.trim().length > 0
    );
    if (validChapters.length === 0) {
      setCrawlError('Vui lòng nhập ít nhất 1 liên kết chương truyện hợp lệ.');
      return;
    }

    setIsCrawling(true);
    setCrawlError(null);
    updateGuardrail({
      activeTasks: 2,
      renderState: RenderControlState.RUNNING,
      progressPercent: 15,
      statusText: 'Đang quét 2 lớp (HTML + Trình duyệt động Auto-Scroll)...',
    });

    try {
      const response = await fetch('/api/scrape-chapters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chapters: validChapters,
          projectSlug: activeProject.folderSlug,
          rootPath: activeProject.rootPath,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || 'Không thể quét liên kết chương.');
      }

      const resultMap = new Map<
        string,
        {
          status: 'done' | 'error';
          crawlerLayer?: 'html_fast' | 'headless_browser';
          images: MangaImage[];
          error?: string;
        }
      >();
      const collectedImages: MangaImage[] = [];

      for (const item of payload.results || []) {
        resultMap.set(item.chapterId, item);
        if (Array.isArray(item.images)) {
          collectedImages.push(...item.images);
        }
      }

      updateActiveProject((proj) => ({
        ...proj,
        chapters: sortChaptersByNumber(
          proj.chapters.map((ch) => {
            const res = resultMap.get(ch.id);
            if (!res) return ch;
            return {
              ...ch,
              status: res.status,
              crawlerLayer: res.crawlerLayer,
              errorMessage: res.error,
            };
          })
        ),
        images: collectedImages,
        scenes: [],
      }));

      if (collectedImages.length === 0) {
        const firstErr = Array.from(resultMap.values()).find(
          (r) => r.error
        )?.error;
        setCrawlError(
          firstErr ||
            'Không tìm thấy ảnh trang truyện hợp lệ (>= 300×300px). Hãy kiểm tra lại link hoặc dùng dữ liệu mẫu để thử nghiệm.'
        );
      } else {
        setActiveStep(StudioStep.CURATION);
      }
    } catch (err) {
      setCrawlError(
        err instanceof Error ? err.message : 'Lỗi kết nối máy chủ quét truyện.'
      );
    } finally {
      setIsCrawling(false);
      updateGuardrail({
        activeTasks: 0,
        renderState: RenderControlState.IDLE,
        progressPercent: 100,
        statusText: 'Hoàn tất thu thập ảnh',
      });
    }
  };

  const handleToggleImage = (imageId: string) => {
    updateActiveProject((proj) => ({
      ...proj,
      images: proj.images.map((img) =>
        img.id === imageId ? { ...img, checked: !img.checked } : img
      ),
    }));
  };

  const handleSelectAllInChapter = (
    chapterId: string | 'all',
    checked: boolean
  ) => {
    updateActiveProject((proj) => ({
      ...proj,
      images: proj.images.map((img) =>
        chapterId === 'all' || img.chapterId === chapterId
          ? { ...img, checked }
          : img
      ),
    }));
  };

  const handleExcludeSuspectedAds = () => {
    updateActiveProject((proj) => ({
      ...proj,
      images: proj.images.map((img) =>
        img.isSuspectedAd ? { ...img, checked: false } : img
      ),
    }));
  };

  const handleCancelAiAnalysis = useCallback(async () => {
    aiAbortControllerRef.current?.abort();
    aiAbortControllerRef.current = null;
    await fetch('/api/jobs/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Người dùng đã dừng phân tích AI.' }),
    }).catch(() => {});
    setIsAnalyzingAi(false);
    updateGuardrail({
      activeTasks: 0,
      renderState: RenderControlState.ABORTED,
      statusText: 'Đã dừng phân tích AI theo yêu cầu',
    });
  }, [updateGuardrail]);

  const handleRunAiAnalysis = async (
    styleHint: string,
    options?: {
      preferredGroupSize?: 4 | 5;
      aspectRatio?: VideoAspectRatio;
      defaultFrameMode?: FrameLayoutMode;
    }
  ) => {
    if (!activeProject) return;
    const approvedImages = filterApprovedImages(activeProject.images);
    if (approvedImages.length === 0) {
      setAiError('Không có ảnh nào được chọn để gửi tới AI.');
      return;
    }

    const aspectRatio = normalizeAspectRatio(
      options?.aspectRatio ?? activeProject.aspectRatio,
      '16:9'
    );
    const defaultFrameMode = normalizeLayoutMode(
      options?.defaultFrameMode ?? activeProject.defaultFrameMode,
      'spotlight_grid'
    );
    const preferredGroupSize = options?.preferredGroupSize ?? 4;

    aiAbortControllerRef.current?.abort();
    const controller = new AbortController();
    aiAbortControllerRef.current = controller;

    setIsAnalyzingAi(true);
    setAiError(null);

    try {
      const response = await fetch('/api/ai/analyze-recap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          projectName: activeProject.name,
          chapters: activeProject.chapters,
          images: approvedImages,
          styleHint,
          aspectRatio,
          defaultFrameMode,
          preferredGroupSize,
          externalVoiceDurationMs: activeProject.externalVoice?.durationMs ?? null,
          speed: activeProject.voiceSettings.speed,
          projectSlug: activeProject.folderSlug,
          rootPath: activeProject.rootPath,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || 'Phân tích AI thất bại.');
      }

      const tslDoc = payload.tslDocument as TslDocument;
      const scenes = (payload.scenes || []) as RecapScene[];
      const cleanScriptText =
        typeof payload.cleanScriptText === 'string'
          ? payload.cleanScriptText
          : buildCleanScriptText(tslDoc.scenes);

      updateActiveProject((proj) => ({
        ...proj,
        aspectRatio,
        defaultFrameMode,
        tslDocument: tslDoc,
        cleanScriptText,
        storySummary: payload.storySummary || tslDoc.story_summary,
        setting: payload.setting || tslDoc.setting,
        climax: payload.climax || tslDoc.climax,
        characters: (payload.characters || tslDoc.characters) as CharacterProfile[],
        scenes,
      }));
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setAiError(
          err instanceof Error ? err.message : 'Lỗi khi phân tích truyện bằng AI.'
        );
      }
    } finally {
      aiAbortControllerRef.current = null;
      setIsAnalyzingAi(false);
      fetchDraftSummary();
    }
  };

  const handleInitManualScript = (preferredGroupSize: 4 | 5 = 4) => {
    if (!activeProject) return;
    const approvedImages = filterApprovedImages(activeProject.images);
    if (approvedImages.length === 0) return;

    const aspectRatio = normalizeAspectRatio(activeProject.aspectRatio, '16:9');
    const defaultFrameMode = normalizeLayoutMode(
      activeProject.defaultFrameMode,
      'spotlight_grid'
    );

    const seedBeatMap: Record<string, string> = {
      'demo-img-1':
        'Mở đầu giữa đêm mưa tầm tã trên sân thượng Seoul, thanh niên nhân vật chính bỗng thấy bàn tay phát ra luồng ma lực xanh rực cháy cực kỳ khét.',
      'demo-img-2':
        'Chưa kịp hoàn hồn thì ngay dưới ga tàu điện ngầm bỏ hoang, một khe nứt không gian xé toạc thả ra con quái thú bóng đêm nhìn gắt thực sự.',
      'demo-img-3':
        'Không ngán bố con thằng nào, anh main vung ngay thanh kiếm bạc chém tan màn sương hắc ám tạo cú va chạm nổ tung màn hình.',
      'demo-img-4':
        'Nối tiếp sang chương hai, hành trình dẫn lối vào thánh đường thư viện cổ sáng rực đèn lồng nơi ông thầy bí ẩn đã đứng chờ cùng cuốn ma thư.',
      'demo-img-5':
        'Và ngay khoảnh khắc bí mật được phanh phui dưới ánh trăng, hai đối thủ truyền kiếp lại rút kiếm đối đầu cực căng thẳng.',
    };

    const groups = groupImagesForTslScenes(approvedImages, preferredGroupSize);
    const segmentsInput = groups.map((group, gIdx) => {
      const subBeats = group.map((img) => {
        const cue = sanitizeCleanScriptSegment(
          seedBeatMap[img.id] ||
            `Sang tới khung hình trang ${img.pageIndex + 1} của chương ${img.chapterNumber}, tình tiết câu chuyện tiếp tục đẩy lên cao trào mới đầy bất ngờ.`
        );
        return {
          image_id: img.id,
          cue_text: cue,
          weight: Math.max(8, cue.length),
        };
      });

      return {
        chapter_index: group[0].chapterNumber,
        text_segment: subBeats.map((b) => b.cue_text).join(' '),
        image_ids: group.map((img) => img.id),
        sub_beats: subBeats,
        layout_mode: (gIdx % 2 === 0
          ? defaultFrameMode
          : defaultFrameMode === 'vertical_cascade'
            ? 'spotlight_grid'
            : 'vertical_cascade') as FrameLayoutMode,
        mood: SceneMood.TENSE,
      };
    });

    const characters: CharacterProfile[] = [
      {
        name: 'Anh main',
        role: 'Nhân vật chính thức tỉnh sức mạnh',
        pronouns: 'cậu / anh main',
        appearance: 'Áo khoác tối màu, tay phát ma lực xanh lam',
        relationships: 'Đệ tử mới của ông thầy bí ẩn',
      },
      {
        name: 'Ông thầy bí ẩn',
        role: 'Người nắm giữ ma thư cổ',
        pronouns: 'ông thầy / lão',
        appearance: 'Áo choàng thánh đường cổ, cầm sách ma pháp',
        relationships: 'Người dẫn dắt anh main',
      },
    ];
    const storySummary =
      'Từ đêm mưa thức tỉnh sức mạnh trên sân thượng, nhân vật chính đụng độ quái thú bóng đêm dưới ga tàu điện ngầm rồi tiến vào thánh đường thư viện cổ khám phá bí mật cùng người thầy bí ẩn.';

    const tslDocument = buildTslDocument({
      projectName: activeProject.name,
      aspectRatio,
      defaultFrameMode,
      storySummary,
      setting: 'Thành phố Seoul hiện đại về đêm & thánh đường thư viện cổ.',
      climax: 'Đụng độ quái thú khe nứt & màn đối đầu dưới ánh trăng.',
      characters,
      segments: segmentsInput,
      externalVoiceDurationMs: activeProject.externalVoice?.durationMs ?? null,
      speed: activeProject.voiceSettings.speed,
    });

    const sortedChapters = sortChaptersByNumber(activeProject.chapters);
    const scenes = tslDocumentToRecapScenes(
      tslDocument,
      approvedImages,
      sortedChapters
    );
    const cleanScriptText = buildCleanScriptText(tslDocument.scenes);

    setAiError(null);
    updateActiveProject((proj) => ({
      ...proj,
      aspectRatio,
      defaultFrameMode,
      tslDocument,
      cleanScriptText,
      storySummary,
      setting: tslDocument.setting,
      climax: tslDocument.climax,
      characters,
      scenes,
    }));
  };

  const syncVoiceFileWithGemini = useCallback(
    async (
      proj: ProjectWorkspace,
      file: File,
      durationMs: number,
      targetDoc: TslDocument
    ) => {
      setIsSyncingVoice(true);
      setVoiceSyncError(null);
      updateGuardrail({
        activeTasks: 1,
        renderState: RenderControlState.RUNNING,
        progressPercent: 40,
        statusText: 'Gemini đang nghe nhịp giọng đọc & căn mốc thời gian .TSL...',
      });

      try {
        const arrBuf = await file.arrayBuffer();
        const audioBase64 = arrayBufferToBase64(arrBuf);
        const approvedImages = filterApprovedImages(proj.images);

        const res = await fetch('/api/ai/sync-external-voice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: file.type || 'audio/mpeg',
            durationMs,
            tslDocument: targetDoc,
            chapters: proj.chapters,
            images: approvedImages,
          }),
        });

        const payload = await res.json();
        if (!res.ok) {
          throw new Error(
            payload.error || 'Không thể phân tích audio bằng Gemini AI.'
          );
        }

        const alignedDoc = payload.tslDocument as TslDocument;
        const alignedScenes = (payload.scenes || []) as RecapScene[];

        updateActiveProject((curr) => ({
          ...curr,
          tslDocument: alignedDoc,
          scenes: alignedScenes,
          externalVoice: curr.externalVoice
            ? {
                ...curr.externalVoice,
                aiAligned: true,
                syncNote:
                  payload.syncMode === 'gemini'
                    ? `Đã căn khớp ${alignedDoc.scenes.length} cảnh bằng Gemini AI`
                    : `Đã căn khớp ${alignedDoc.scenes.length} cảnh bằng FFmpeg ngoại tuyến (${payload.detectedPauses ?? 0} điểm nghỉ)`,
              }
            : undefined,
        }));
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Chưa thể căn mốc giọng nói tự động.';
        setVoiceSyncError(
          `${msg} (Hệ thống vẫn giữ tạm thời lượng chia tỷ lệ theo độ dài file âm thanh.)`
        );
      } finally {
        setIsSyncingVoice(false);
        updateGuardrail({
          activeTasks: 0,
          renderState: RenderControlState.IDLE,
          progressPercent: 100,
          statusText: 'Hoàn tất đồng bộ Voice ngoài',
        });
      }
    },
    [updateActiveProject, updateGuardrail]
  );

  const handleUploadExternalVoice = async (file: File) => {
    if (!activeProject) return;
    setVoiceSyncError(null);

    const objectUrl = URL.createObjectURL(file);
    let durationMs = 0;

    try {
      const arrBuf = await file.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        try {
          const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
          durationMs = Math.round(decoded.duration * 1000);
        } finally {
          ctx.close().catch(() => {});
        }
      }
    } catch {
      // Fallback to HTMLAudioElement metadata below
    }

    if (!durationMs || !Number.isFinite(durationMs)) {
      durationMs = await new Promise<number>((resolve, reject) => {
        const audio = new Audio(objectUrl);
        audio.preload = 'metadata';
        audio.onloadedmetadata = () => {
          const sec = audio.duration;
          if (Number.isFinite(sec) && sec > 0) {
            resolve(Math.round(sec * 1000));
          } else {
            reject(new Error('Không thể đọc thời lượng file âm thanh.'));
          }
        };
        audio.onerror = () =>
          reject(new Error('Định dạng âm thanh không được trình duyệt hỗ trợ.'));
      });
    }

    externalVoiceFilesRef.current.set(activeProject.id, file);

    let baselineDoc: TslDocument | undefined;

    updateActiveProject((proj) => {
      if (proj.externalVoice?.objectUrl) {
        URL.revokeObjectURL(proj.externalVoice.objectUrl);
      }

      const nextExternalVoice = {
        fileName: file.name,
        mimeType: file.type || 'audio/mpeg',
        durationMs,
        objectUrl,
        aiAligned: false,
        syncNote: 'Đang chia mốc theo độ dài audio...',
      };

      const nextVoiceSettings: VoiceSettings = {
        ...proj.voiceSettings,
        engine: VoiceEngine.EXTERNAL_AUDIO,
      };

      if (proj.tslDocument) {
        const retimedDoc = allocateTslTimings(
          proj.tslDocument,
          durationMs,
          proj.voiceSettings.speed
        );
        baselineDoc = retimedDoc;
        const approvedImages = filterApprovedImages(proj.images);
        const sortedChapters = sortChaptersByNumber(proj.chapters);
        const nextScenes = tslDocumentToRecapScenes(
          retimedDoc,
          approvedImages,
          sortedChapters
        );
        return {
          ...proj,
          externalVoice: nextExternalVoice,
          voiceSettings: nextVoiceSettings,
          tslDocument: retimedDoc,
          cleanScriptText: buildCleanScriptText(retimedDoc.scenes),
          scenes: nextScenes,
        };
      }

      return {
        ...proj,
        externalVoice: nextExternalVoice,
        voiceSettings: nextVoiceSettings,
      };
    });

    const docToSync = baselineDoc || activeProject.tslDocument;
    if (docToSync && docToSync.scenes.length > 0) {
      await syncVoiceFileWithGemini(activeProject, file, durationMs, docToSync);
    }
  };

  const handleManualGeminiVoiceSync = async () => {
    if (!activeProject || !activeProject.externalVoice || !activeProject.tslDocument) {
      return;
    }
    const file = externalVoiceFilesRef.current.get(activeProject.id);
    if (!file) {
      setVoiceSyncError(
        'Vui lòng chọn lại file âm thanh từ máy tính để gửi Gemini phân tích nhịp giọng.'
      );
      return;
    }
    await syncVoiceFileWithGemini(
      activeProject,
      file,
      activeProject.externalVoice.durationMs,
      activeProject.tslDocument
    );
  };

  const handleClearExternalVoice = () => {
    if (activeProject) {
      externalVoiceFilesRef.current.delete(activeProject.id);
    }
    setVoiceSyncError(null);
    updateActiveProject((proj) => {
      if (proj.externalVoice?.objectUrl) {
        URL.revokeObjectURL(proj.externalVoice.objectUrl);
      }
      const nextVoiceSettings: VoiceSettings = {
        ...proj.voiceSettings,
        engine: VoiceEngine.NO_VOICE,
      };
      if (proj.tslDocument) {
        const retimedDoc = allocateTslTimings(
          proj.tslDocument,
          null,
          proj.voiceSettings.speed
        );
        const approvedImages = filterApprovedImages(proj.images);
        const sortedChapters = sortChaptersByNumber(proj.chapters);
        return {
          ...proj,
          externalVoice: undefined,
          voiceSettings: nextVoiceSettings,
          tslDocument: retimedDoc,
          scenes: tslDocumentToRecapScenes(
            retimedDoc,
            approvedImages,
            sortedChapters
          ),
        };
      }
      return {
        ...proj,
        externalVoice: undefined,
        voiceSettings: nextVoiceSettings,
      };
    });
  };

  const handleImportTslFile = async (file: File) => {
    if (!activeProject) return;
    try {
      const text = await file.text();
      const parsedDoc = parseAndValidateTslJson(text);
      const extMs =
        activeProject.externalVoice?.durationMs ??
        (parsedDoc.external_voice_duration_sec
          ? Math.round(parsedDoc.external_voice_duration_sec * 1000)
          : null);
      const retimedDoc =
        activeProject.externalVoice?.durationMs && parsedDoc.scenes.length > 0
          ? allocateTslTimings(
              parsedDoc,
              activeProject.externalVoice.durationMs,
              activeProject.voiceSettings.speed
            )
          : parsedDoc.scenes.every((s) => s.end_ms > s.start_ms)
            ? parsedDoc
            : allocateTslTimings(parsedDoc, extMs, activeProject.voiceSettings.speed);

      const approvedImages = filterApprovedImages(activeProject.images);
      const sortedChapters = sortChaptersByNumber(activeProject.chapters);
      const scenes = tslDocumentToRecapScenes(
        retimedDoc,
        approvedImages,
        sortedChapters
      );
      setAiError(null);
      updateActiveProject((proj) => ({
        ...proj,
        aspectRatio: retimedDoc.aspect_ratio,
        defaultFrameMode: retimedDoc.default_layout_mode,
        tslDocument: retimedDoc,
        cleanScriptText: buildCleanScriptText(retimedDoc.scenes),
        storySummary: retimedDoc.story_summary || proj.storySummary,
        setting: retimedDoc.setting || proj.setting,
        climax: retimedDoc.climax || proj.climax,
        characters:
          retimedDoc.characters.length > 0
            ? retimedDoc.characters
            : proj.characters,
        scenes,
      }));
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Không thể đọc file .tsl đã chọn.'
      );
    }
  };

  const handleUpdateVideoLayoutConfig = (patch: {
    aspectRatio?: VideoAspectRatio;
    defaultFrameMode?: FrameLayoutMode;
  }) => {
    updateActiveProject((proj) => {
      const nextRatio = normalizeAspectRatio(
        patch.aspectRatio ?? proj.aspectRatio,
        '16:9'
      );
      const nextMode = normalizeLayoutMode(
        patch.defaultFrameMode ?? proj.defaultFrameMode,
        'spotlight_grid'
      );

      if (!proj.tslDocument) {
        return {
          ...proj,
          aspectRatio: nextRatio,
          defaultFrameMode: nextMode,
        };
      }

      const nextDoc: TslDocument = {
        ...proj.tslDocument,
        aspect_ratio: nextRatio,
        default_layout_mode: nextMode,
        scenes: proj.tslDocument.scenes.map((sc) => ({
          ...sc,
          aspect_ratio: nextRatio,
          layout_mode: patch.defaultFrameMode ? nextMode : sc.layout_mode,
        })),
      };
      const approvedImages = filterApprovedImages(proj.images);
      const sortedChapters = sortChaptersByNumber(proj.chapters);

      return {
        ...proj,
        aspectRatio: nextRatio,
        defaultFrameMode: nextMode,
        tslDocument: nextDoc,
        scenes: tslDocumentToRecapScenes(nextDoc, approvedImages, sortedChapters),
      };
    });
  };

  const handleUpdateScene = (sceneId: string, patch: Partial<RecapScene>) => {
    updateActiveProject((proj) => {
      const updatedScenes = proj.scenes.map((s) => {
        if (s.id !== sceneId) return s;
        const sanitizedText =
          patch.narration_text !== undefined
            ? sanitizeCleanScriptSegment(patch.narration_text)
            : s.narration_text;
        return {
          ...s,
          ...patch,
          narration_text: sanitizedText,
        };
      });

      if (proj.tslDocument) {
        const nextDoc = allocateTslTimings(
          {
            ...proj.tslDocument,
            scenes: proj.tslDocument.scenes.map((sc, idx) => {
              const matchingScene = updatedScenes[idx];
              if (!matchingScene || matchingScene.id !== sceneId) return sc;
              const newText = matchingScene.narration_text;
              const nextWeight =
                patch.weight ??
                (patch.narration_text !== undefined
                  ? computeTimeWeightFromText(newText)
                  : sc.weight);
              return {
                ...sc,
                text_segment: newText,
                layout_mode: matchingScene.frameMode ?? sc.layout_mode,
                mood: matchingScene.mood,
                weight: nextWeight,
              };
            }),
          },
          proj.externalVoice?.durationMs ?? null,
          proj.voiceSettings.speed
        );

        const approvedImages = filterApprovedImages(proj.images);
        const sortedChapters = sortChaptersByNumber(proj.chapters);
        const syncedScenes = tslDocumentToRecapScenes(
          nextDoc,
          approvedImages,
          sortedChapters
        );

        return {
          ...proj,
          tslDocument: nextDoc,
          cleanScriptText: buildCleanScriptText(nextDoc.scenes),
          scenes: syncedScenes,
        };
      }

      return {
        ...proj,
        scenes: syncSceneTimings(updatedScenes).scenes,
      };
    });
  };

  const handleDownloadFilteredImagesZip = async () => {
    if (!activeProject) return;
    const approvedImages = filterApprovedImages(activeProject.images);
    if (approvedImages.length === 0) return;

    const res = await fetch('/api/export/filtered-images-zip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectSlug: activeProject.folderSlug,
        rootPath: activeProject.rootPath,
        images: approvedImages,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(
        (errData as { error?: string }).error || 'Không thể đóng gói thư mục ảnh ZIP.'
      );
    }

    const zipBlob = await res.blob();
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeProject.folderSlug || 'manga'}-anh-da-loc.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex flex-col">
      <StudioHeader
        activeStep={activeStep}
        hasActiveProject={Boolean(activeProject)}
        hasScenes={Boolean(activeProject && activeProject.scenes.length > 0)}
        onSelectStep={handleSelectStep}
        onOpenCreateProject={() => setIsCreateModalOpen(true)}
        onOpenStorageSettings={() => setIsStorageSettingsOpen(true)}
        onQuickExport={() => handleSelectStep(StudioStep.PREVIEW_EXPORT)}
      />

      <ResourceMonitorBar
        activeProjectName={
          activeStep !== StudioStep.PROJECTS ? activeProject?.name : undefined
        }
        telemetry={telemetry}
        guardrail={guardrail}
        localAiStatus={localAiStatus}
        localAiPowerMode={localAiPowerMode}
        onChangeLocalAiPowerMode={handleChangeLocalAiPowerMode}
        onReleaseVram={handleReleaseVram}
        isReleasingVram={isReleasingVram}
        releaseVramNotice={releaseVramNotice}
        onOpenSettings={() => setIsStorageSettingsOpen(true)}
        onOpenInstallFolder={handleOpenInstallFolder}
        onTriggerBootstrap={handleTriggerPortableBootstrap}
        openFolderNotice={openFolderNotice}
        onPause={() => {
          fetch('/api/jobs/pause', { method: 'POST' }).catch(() => {});
          if (guardrail.renderState === RenderControlState.RUNNING) {
            updateGuardrail({
              renderState: RenderControlState.PAUSED,
              statusText: 'Đã tạm dừng xử lý',
            });
          }
        }}
        onResume={() => {
          fetch('/api/jobs/resume', { method: 'POST' }).catch(() => {});
          if (guardrail.renderState === RenderControlState.PAUSED) {
            updateGuardrail({
              renderState: RenderControlState.RUNNING,
              statusText: 'Đang tiếp tục...',
            });
          }
        }}
        onAbort={() => {
          aiAbortControllerRef.current?.abort();
          fetch('/api/jobs/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: 'Người dùng đã nhấn Hủy.' }),
          }).catch(() => {});
          updateGuardrail({
            renderState: RenderControlState.ABORTED,
            activeTasks: 0,
            statusText: 'Đã hủy xử lý',
          });
        }}
      />

      <main className="flex-1">
        {(activeStep === StudioStep.PROJECTS || !activeProject) && (
          <ProjectsDashboard
            projects={projects}
            preferences={preferences}
            onOpenCreateModal={() => setIsCreateModalOpen(true)}
            onOpenStorageSettings={() => setIsStorageSettingsOpen(true)}
            onOpenProject={handleOpenProject}
            onRenameProject={handleRenameProject}
            onDeleteProject={handleDeleteProject}
            onCreateDemoProject={handleCreateDemoProject}
          />
        )}

        {activeStep === StudioStep.CRAWLER && activeProject && (
          <ChapterCrawlerStep
            projectName={activeProject.name}
            projectPath={activeProject.fullPath}
            chapters={activeProject.chapters}
            isCrawling={isCrawling}
            crawlError={crawlError}
            onBackToProjects={() => handleSelectStep(StudioStep.PROJECTS)}
            onUpdateChapter={handleUpdateChapter}
            onAddChapter={handleAddChapter}
            onRemoveChapter={handleRemoveChapter}
            onMoveChapter={handleMoveChapter}
            onAutoSortChapters={handleAutoSortChapters}
            onStartCrawl={handleStartCrawl}
            onLoadDemoIntoProject={handleLoadDemoIntoProject}
          />
        )}

        {activeStep === StudioStep.CURATION && activeProject && (
          <VisualCurationStep
            chapters={activeProject.chapters}
            images={activeProject.images}
            onToggleImage={handleToggleImage}
            onSelectAllInChapter={handleSelectAllInChapter}
            onExcludeSuspectedAds={handleExcludeSuspectedAds}
            onProceedToScript={() => handleSelectStep(StudioStep.SCRIPT_VOICE)}
          />
        )}

        {activeStep === StudioStep.SCRIPT_VOICE && activeProject && (
          <ScriptVoiceStep
            projectName={activeProject.name}
            projectFolderSlug={activeProject.folderSlug}
            chapters={activeProject.chapters}
            images={activeProject.images}
            scenes={activeProject.scenes}
            tslDocument={activeProject.tslDocument}
            cleanScriptText={activeProject.cleanScriptText}
            storySummary={activeProject.storySummary}
            setting={activeProject.setting}
            climax={activeProject.climax}
            characters={activeProject.characters}
            externalVoice={activeProject.externalVoice}
            hasUploadedAudioFile={externalVoiceFilesRef.current.has(activeProject.id)}
            aspectRatio={normalizeAspectRatio(activeProject.aspectRatio, '16:9')}
            defaultFrameMode={normalizeLayoutMode(
              activeProject.defaultFrameMode,
              'spotlight_grid'
            )}
            voiceSettings={activeProject.voiceSettings}
            localAiStatus={localAiStatus}
            localAiPowerMode={localAiPowerMode}
            onChangeLocalAiPowerMode={handleChangeLocalAiPowerMode}
            draftSummary={draftSummary}
            onClearDraft={handleClearDraft}
            onTriggerBootstrap={handleTriggerPortableBootstrap}
            isAnalyzingAi={isAnalyzingAi}
            aiError={aiError}
            isSyncingVoice={isSyncingVoice}
            voiceSyncError={voiceSyncError}
            onUpdateVideoLayout={handleUpdateVideoLayoutConfig}
            onUploadExternalVoice={handleUploadExternalVoice}
            onSyncExternalVoiceWithGemini={handleManualGeminiVoiceSync}
            onClearExternalVoice={handleClearExternalVoice}
            onImportTslFile={handleImportTslFile}
            onRunAiAnalysis={handleRunAiAnalysis}
            onCancelAiAnalysis={handleCancelAiAnalysis}
            onInitManualScript={handleInitManualScript}
            onUpdateScene={handleUpdateScene}
            onDownloadFilteredImagesZip={handleDownloadFilteredImagesZip}
            onProceedToPreview={() =>
              handleSelectStep(StudioStep.PREVIEW_EXPORT)
            }
            onOpenSettings={() => setIsStorageSettingsOpen(true)}
            onOpenInstallFolder={handleOpenInstallFolder}
          />
        )}

        {activeStep === StudioStep.PREVIEW_EXPORT && activeProject && (
          <MotionPreviewStep
            projectName={activeProject.name}
            projectFolderSlug={activeProject.folderSlug}
            images={activeProject.images}
            scenes={activeProject.scenes}
            tslDocument={activeProject.tslDocument}
            cleanScriptText={activeProject.cleanScriptText}
            externalVoice={activeProject.externalVoice}
            hasUploadedAudioFile={externalVoiceFilesRef.current.has(activeProject.id)}
            isSyncingVoice={isSyncingVoice}
            aspectRatio={normalizeAspectRatio(activeProject.aspectRatio, '16:9')}
            defaultFrameMode={normalizeLayoutMode(
              activeProject.defaultFrameMode,
              'spotlight_grid'
            )}
            guardrail={guardrail}
            onUpdateVideoLayout={handleUpdateVideoLayoutConfig}
            onUploadExternalVoice={handleUploadExternalVoice}
            onSyncExternalVoiceWithGemini={handleManualGeminiVoiceSync}
            onClearExternalVoice={handleClearExternalVoice}
            onImportTslFile={handleImportTslFile}
            onDownloadFilteredImagesZip={handleDownloadFilteredImagesZip}
            onChangePerformanceMode={handleChangePerformanceMode}
            onUpdateGuardrail={updateGuardrail}
          />
        )}
      </main>

      <CreateProjectModal
        isOpen={isCreateModalOpen}
        preferences={preferences}
        onClose={() => setIsCreateModalOpen(false)}
        onCreateProject={handleCreateProject}
      />

      <StorageSettingsModal
        isOpen={isStorageSettingsOpen}
        preferences={preferences}
        localAiStatus={localAiStatus}
        localAiPowerMode={localAiPowerMode}
        onChangeLocalAiPowerMode={handleChangeLocalAiPowerMode}
        onReleaseVram={handleReleaseVram}
        onTriggerBootstrap={handleTriggerPortableBootstrap}
        onRefreshLocalAiStatus={fetchLocalAiStatus}
        onClose={() => setIsStorageSettingsOpen(false)}
        onSavePreferences={handleSavePreferences}
      />
    </div>
  );
}
