import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  formatChapterFolderName,
  slugifyWindowsFolderName,
} from '../src/utils/mangaPipeline.ts';
import { getSettingsDir } from './settingsStore.ts';

export function getWorkspacesFallbackDir(): string {
  return path.resolve(getSettingsDir(), '.workspaces');
}

/**
 * Resolves the physical folder on disk for a project:
 * - On Windows 11, honors user-selected Windows drive root paths (e.g., `E:\` + `manga2` -> `E:\manga2\`).
 * - In POSIX dev/container environments, stores inside `.workspaces/<slug>` (or explicit temp/data root in tests).
 */
export function resolveProjectDiskDir(
  projectSlug?: string,
  rootPath?: string
): string {
  const safeSlug = slugifyWindowsFolderName(projectSlug || 'Du-An-Recap-Moi');
  const trimmedRoot = (rootPath || '').trim();

  if (
    process.platform === 'win32' &&
    trimmedRoot &&
    /^[A-Za-z]:[\\/]/.test(trimmedRoot)
  ) {
    const baseDir = path.resolve(trimmedRoot);
    return path.resolve(baseDir, safeSlug);
  }

  if (process.platform !== 'win32' && trimmedRoot.startsWith('/')) {
    const resolvedRoot = path.resolve(trimmedRoot);
    const tmpRoot = path.resolve(os.tmpdir());
    const dataRoot = path.resolve(getSettingsDir());
    if (
      resolvedRoot.startsWith(tmpRoot + path.sep) ||
      resolvedRoot === tmpRoot ||
      resolvedRoot.startsWith(dataRoot + path.sep) ||
      resolvedRoot === dataRoot
    ) {
      return path.resolve(resolvedRoot, safeSlug);
    }
  }

  return path.resolve(getWorkspacesFallbackDir(), safeSlug);
}

/**
 * Ensures `<projectDir>/images/(Chuong-X)` and `<projectDir>/output` exist on disk.
 */
export function ensureProjectFolderTree(
  projectDir: string,
  chapterNumber?: number
): {
  imagesDir: string;
  outputDir: string;
  chapterImagesDir?: string;
} {
  const imagesDir = path.join(projectDir, 'images');
  const outputDir = path.join(projectDir, 'output');
  fs.mkdirSync(imagesDir, { recursive: true });
  fs.mkdirSync(outputDir, { recursive: true });

  if (typeof chapterNumber === 'number') {
    const chapterImagesDir = path.join(
      imagesDir,
      formatChapterFolderName(chapterNumber)
    );
    fs.mkdirSync(chapterImagesDir, { recursive: true });
    return { imagesDir, outputDir, chapterImagesDir };
  }

  return { imagesDir, outputDir };
}

const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Strictly validates that a relative image path stays inside `<projectDir>/images/`
 * and points to an allowed image extension (prevents path traversal).
 */
export function resolveSafeProjectImageFile(
  projectDir: string,
  relPath: string
): string | null {
  const cleanRel = (relPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('\0')) return null;

  const imagesDir = path.resolve(projectDir, 'images');
  const candidate = path.resolve(projectDir, cleanRel);
  if (!candidate.startsWith(imagesDir + path.sep)) {
    return null;
  }

  const ext = path.extname(candidate).toLowerCase();
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    return null;
  }

  return candidate;
}
