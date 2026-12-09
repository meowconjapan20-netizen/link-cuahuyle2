import {
  PerformanceMode,
  ProjectWorkspace,
  VoiceEngine,
  WorkspacePreferences,
} from '../types/manga';
import {
  joinProjectPath,
  slugifyWindowsFolderName,
} from './mangaPipeline';
import {
  normalizeAspectRatio,
  normalizeLayoutMode,
} from './tslPipeline';

const PROJECTS_STORAGE_KEY = 'manga_recap_projects_v1';
const PREFS_STORAGE_KEY = 'manga_recap_workspace_prefs_v1';
const IDB_NAME = 'manga_recap_fs_handles';
const IDB_STORE = 'handles';
const ROOT_HANDLE_KEY = 'default_root_dir_handle';

export const DEFAULT_PREFERENCES: WorkspacePreferences = {
  defaultRootPath: 'D:\\MangaRecapProjects',
  defaultFolderLabel: 'MangaRecapProjects',
  alwaysAskSaveLocation: false,
  hasChosenInitialFolder: false,
  performanceMode: PerformanceMode.AUTO,
  localAiPowerMode: 'balanced_50_50',
};

export function loadWorkspacePreferences(): WorkspacePreferences {
  if (typeof window === 'undefined') return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<WorkspacePreferences>;
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function saveWorkspacePreferences(prefs: WorkspacePreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota issues
  }
}

export function loadSavedProjects(): ProjectWorkspace[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ProjectWorkspace[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((proj) => ({
      ...proj,
      aspectRatio: normalizeAspectRatio(proj.aspectRatio, '16:9'),
      defaultFrameMode: normalizeLayoutMode(proj.defaultFrameMode, 'spotlight_grid'),
      voiceSettings: {
        engine:
          proj.voiceSettings?.engine === VoiceEngine.EXTERNAL_AUDIO
            ? VoiceEngine.EXTERNAL_AUDIO
            : VoiceEngine.NO_VOICE,
        speed:
          typeof proj.voiceSettings?.speed === 'number'
            ? proj.voiceSettings.speed
            : 1.0,
      },
    }));
  } catch {
    return [];
  }
}

export function saveProjectsList(projects: ProjectWorkspace[]): void {
  if (typeof window === 'undefined') return;
  try {
    // Strip transient blob: URLs before JSON serialization
    const serializable = projects.map((p) => ({
      ...p,
      externalVoice: p.externalVoice
        ? {
            fileName: p.externalVoice.fileName,
            mimeType: p.externalVoice.mimeType,
            durationMs: p.externalVoice.durationMs,
            aiAligned: p.externalVoice.aiAligned,
            syncNote: p.externalVoice.syncNote,
          }
        : undefined,
      scenes: p.scenes,
    }));
    window.localStorage.setItem(
      PROJECTS_STORAGE_KEY,
      JSON.stringify(serializable)
    );
  } catch {
    // ignore storage quota errors
  }
}

export function buildNewProjectWorkspace(params: {
  name: string;
  rootPath: string;
  performanceMode: PerformanceMode;
}): ProjectWorkspace {
  const now = new Date().toISOString();
  const folderSlug = slugifyWindowsFolderName(params.name);
  const fullPath = joinProjectPath(params.rootPath, folderSlug);

  return {
    id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: params.name.trim(),
    folderSlug,
    rootPath: params.rootPath.trim() || DEFAULT_PREFERENCES.defaultRootPath,
    fullPath,
    createdAt: now,
    updatedAt: now,
    chapters: [
      {
        id: `ch-${Date.now()}-1`,
        url: '',
        chapterNumber: 1,
        title: 'Chương 1',
        order: 0,
        status: 'pending',
      },
    ],
    images: [],
    scenes: [],
    aspectRatio: '16:9',
    defaultFrameMode: 'spotlight_grid',
    voiceSettings: {
      engine: VoiceEngine.NO_VOICE,
      speed: 1.0,
    },
    performanceMode: params.performanceMode,
  };
}

/**
 * IndexedDB helper to persist FileSystemDirectoryHandle across browser reloads
 * when the user selects a real local directory via `window.showDirectoryPicker`.
 */
function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveDefaultDirectoryHandle(
  handle: FileSystemDirectoryHandle
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandleDb();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(handle, ROOT_HANDLE_KEY);
  } catch {
    // ignore
  }
}

export async function loadDefaultDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openHandleDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(ROOT_HANDLE_KEY);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function pickLocalDirectory(
  currentRootPath: string
): Promise<{
  cancelled: boolean;
  folderName?: string;
  resolvedPath?: string;
  handle?: FileSystemDirectoryHandle;
}> {
  // 1. Try native Windows 11 Server Picker first if running locally on win32
  try {
    const res = await fetch('/api/system/pick-directory', { method: 'POST' });
    if (res.ok) {
      const data = (await res.json()) as {
        supported: boolean;
        path: string | null;
      };
      if (data.supported) {
        if (!data.path) return { cancelled: true };
        const parts = data.path.split(/[\\/]/).filter(Boolean);
        return {
          cancelled: false,
          folderName: parts[parts.length - 1] || data.path,
          resolvedPath: data.path,
        };
      }
    }
  } catch {
    // continue to browser File System Access API
  }

  // 2. Browser File System Access API (`window.showDirectoryPicker`)
  const win = window as unknown as {
    showDirectoryPicker?: (opts?: {
      mode?: 'read' | 'readwrite';
    }) => Promise<FileSystemDirectoryHandle>;
  };

  if (typeof win.showDirectoryPicker === 'function') {
    try {
      const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
      const basePrefix = currentRootPath.includes(':\\')
        ? currentRootPath.split('\\')[0] + '\\'
        : 'D:\\';
      return {
        cancelled: false,
        folderName: handle.name,
        resolvedPath: `${basePrefix}${handle.name}`,
        handle,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { cancelled: true };
      }
    }
  }

  return { cancelled: false };
}

/**
 * Writes project metadata file into the browser-selected FileSystemDirectoryHandle
 * (if granted) AND notifies the local Express server to sync `project.json` to disk.
 */
export async function persistProjectToLocalDisk(
  project: ProjectWorkspace,
  dirHandle?: FileSystemDirectoryHandle | null
): Promise<void> {
  // Browser File System Access API write
  if (dirHandle) {
    try {
      const subDir = await dirHandle.getDirectoryHandle(project.folderSlug, {
        create: true,
      });
      const fileHandle = await subDir.getFileHandle('project.json', {
        create: true,
      });
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(project, null, 2));
      await writable.close();
    } catch {
      // Permission not active or handle expired; server fallback handles persistence
    }
  }

  // Local Express Server write
  try {
    await fetch('/api/projects/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project }),
    });
  } catch {
    // Offline/non-blocking
  }
}
