export enum StudioStep {
  PROJECTS = 'projects',
  CRAWLER = 'crawler',
  CURATION = 'curation',
  SCRIPT_VOICE = 'script_voice',
  PREVIEW_EXPORT = 'preview_export',
}

export enum SceneMood {
  CALM = 'calm',
  MYSTERY = 'mystery',
  TENSE = 'tense',
  ACTION_CLIMAX = 'action_climax',
  DRAMATIC = 'dramatic',
}

export enum MotionPreset {
  VERTICAL_PAN_ZOOM = 'vertical_pan_zoom',
  KEN_BURNS_IN = 'ken_burns_in',
  KEN_BURNS_OUT = 'ken_burns_out',
  PAN_LTR = 'pan_ltr',
  PAN_RTL = 'pan_rtl',
  IMPACT_ZOOM_SHAKE = 'impact_zoom_shake',
}

export enum VoiceEngine {
  NO_VOICE = 'no_voice',
  EXTERNAL_AUDIO = 'external_audio',
}

export type FrameLayoutMode = 'vertical_cascade' | 'spotlight_grid';

export type VideoAspectRatio = '16:9' | '4:3' | '21:9';

export interface CharacterProfile {
  name: string;
  role: string;
  pronouns: string;
  appearance?: string;
  relationships?: string;
}

export interface TslSubBeat {
  image_id: string;
  cue_text: string;
  weight: number;
  start_sec: number;
  end_sec: number;
  start_ms: number;
  end_ms: number;
}

export interface TslScene {
  scene_id: number;
  chapter_index: number;
  text_segment: string;
  image_ids: string[];
  layout_mode: FrameLayoutMode;
  aspect_ratio: VideoAspectRatio;
  start_sec: number;
  end_sec: number;
  weight: number;
  start_ms: number;
  end_ms: number;
  duration_ms: number;
  sub_beats: TslSubBeat[];
  mood?: SceneMood;
}

export interface TslDocument {
  version: string;
  project_name: string;
  background_color: '#FFFFFF';
  aspect_ratio: VideoAspectRatio;
  default_layout_mode: FrameLayoutMode;
  story_summary: string;
  setting?: string;
  climax?: string;
  characters: CharacterProfile[];
  total_scenes: number;
  external_voice_duration_sec: number | null;
  scenes: TslScene[];
}

export interface ExternalVoiceTrack {
  fileName: string;
  mimeType: string;
  durationMs: number;
  objectUrl?: string;
  aiAligned?: boolean;
  syncNote?: string;
}

export enum RenderControlState {
  IDLE = 'idle',
  RUNNING = 'running',
  PAUSED = 'paused',
  ABORTED = 'aborted',
  COMPLETED = 'completed',
  ERROR = 'error',
}

export enum HardwareEncoderType {
  NVENC = 'h264_nvenc',
  AMF = 'h264_amf',
  QSV = 'h264_qsv',
  CPU_X264 = 'libx264',
}

export enum PerformanceMode {
  AUTO = 'auto',
  SAFE_LOW_VRAM = 'safe_low_vram',
  MAX_BOOST = 'max_boost',
}

export interface ChapterInput {
  id: string;
  url: string;
  chapterNumber: number;
  title: string;
  order: number;
  status: 'pending' | 'crawling' | 'done' | 'error';
  crawlerLayer?: 'html_fast' | 'headless_browser';
  errorMessage?: string;
}

export interface MangaImage {
  id: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  pageIndex: number;
  src: string;
  originalUrl: string;
  localFileName?: string;
  localRelativePath?: string;
  localDiskPath?: string;
  width: number;
  height: number;
  checked: boolean;
  isSuspectedAd?: boolean;
  adReason?: string;
  sourceLabel?: string;
}

export interface RecapScene {
  id: string;
  scene_id: number;
  image_id: string;
  image_ids: string[];
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  order: number;
  narration_text: string;
  detected_languages: string[];
  mood: SceneMood;
  motionPreset: MotionPreset;
  frameMode: FrameLayoutMode;
  aspectRatio: VideoAspectRatio;
  subBeats: TslSubBeat[];
  weight: number;
  audioDurationMs: number;
  durationMs: number;
  startMs: number;
  endMs: number;
}

export interface VoiceSettings {
  engine: VoiceEngine;
  speed: number;
}

export interface ProjectWorkspace {
  id: string;
  name: string;
  folderSlug: string;
  rootPath: string;
  fullPath: string;
  createdAt: string;
  updatedAt: string;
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
  aspectRatio?: VideoAspectRatio;
  defaultFrameMode?: FrameLayoutMode;
  voiceSettings: VoiceSettings;
  performanceMode: PerformanceMode;
  exportedVideoName?: string;
}

export interface WorkspacePreferences {
  defaultRootPath: string;
  defaultFolderLabel: string;
  alwaysAskSaveLocation: boolean;
  hasChosenInitialFolder: boolean;
  performanceMode: PerformanceMode;
  localAiPowerMode?: LocalAiPowerMode;
}

export type AiProvider = 'ollama' | 'gemini';

export type LocalAiPowerMode = 'cpu_eco' | 'balanced_50_50' | 'turbo_max';

export interface DraftCheckpointSummary {
  hasDraft: boolean;
  projectSlug: string;
  completedClusters: number;
  totalClusters: number;
  completedImages: number;
  totalImages: number;
  updatedAt: string;
}

export interface OcrPageResult {
  imageId: string;
  chapterNumber: number;
  pageIndex: number;
  text: string;
  confidence: number;
  engine: 'tesseract_offline' | 'vision_direct';
}

export interface LocalAiBootstrapState {
  inProgress: boolean;
  stage:
    | 'idle'
    | 'checking'
    | 'downloading_ollama'
    | 'extracting_ollama'
    | 'starting_server'
    | 'pulling_model'
    | 'ready'
    | 'error';
  message: string;
  downloadedMb: number;
  totalMb: number;
  percent: number;
  targetModel: string;
  error?: string;
}

export interface LocalAiStatusSnapshot {
  platform: string;
  appRoot: string;
  runtimeDir: string;
  ollamaExePath: string;
  ollamaInstalled: boolean;
  ollamaHost: string;
  ollamaRunning: boolean;
  installedModels: string[];
  hasModelOnDisk: boolean;
  resourcesReady: boolean;
  missingResourcesReason: string;
  recommendedModel: string;
  selectedModel: string;
  aiProvider: AiProvider;
  localAiPowerMode: LocalAiPowerMode;
  hasGeminiApiKey: boolean;
  portableEnv: Record<string, string>;
  bootstrap: LocalAiBootstrapState;
}

export interface ActiveJobTelemetry {
  jobId: string;
  stepIndex: number;
  totalSteps: number;
  stepLabel: string;
  currentItem: number;
  totalItems: number;
  percent: number;
  elapsedMs: number;
  status: RenderControlState;
}

export interface SystemTelemetrySnapshot {
  timestamp: number;
  cpuUsagePercent: number;
  cpuCores: number;
  cpuModel: string;
  ramUsedGb: number;
  ramTotalGb: number;
  appRamMb: number;
  appHeapMb: number;
  gpuAvailable: boolean;
  gpuName: string;
  gpuUtilizationPercent: number | null;
  vramUsedMb: number | null;
  vramTotalMb: number | null;
  gpuTempC: number | null;
  detectedEncoder: HardwareEncoderType;
  ffmpegAvailable: boolean;
  ollamaRunning: boolean;
  ollamaModel: string;
  aiProvider: AiProvider;
  localAiPowerMode: LocalAiPowerMode;
  activeJob: ActiveJobTelemetry | null;
}

export interface HardwareGuardrailState {
  maxCachedImages: number;
  activeCachedImages: number;
  maxConcurrentTasks: number;
  activeTasks: number;
  thermalRestMs: number;
  ffmpegAvailable: boolean;
  ffmpegSource?: 'embedded_static' | 'system_path' | 'unavailable';
  browserEngine?: string;
  detectedEncoder: HardwareEncoderType;
  availableEncoders: HardwareEncoderType[];
  gpuName: string;
  vramMb?: number;
  performanceMode: PerformanceMode;
  estimatedHeapMb: number;
  renderState: RenderControlState;
  progressPercent: number;
  statusText: string;
  elapsedMs?: number;
  stepIndex?: number;
  totalSteps?: number;
}

