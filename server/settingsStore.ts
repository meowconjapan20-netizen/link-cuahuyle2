import fs from 'node:fs';
import path from 'node:path';
import { AiProvider, LocalAiPowerMode } from '../src/types/manga.ts';
import { normalizeLocalAiPowerMode } from './ollamaPower.ts';

export interface LocalAppSettings {
  aiProvider?: AiProvider;
  ollamaHost?: string;
  ollamaModel?: string;
  localAiPowerMode?: LocalAiPowerMode;
  ocrLanguages?: string;
  geminiApiKey?: string;
  defaultRootPath?: string;
  alwaysAskSaveLocation?: boolean;
  updatedAt?: string;
}

export interface SafeSettingsSnapshot {
  aiProvider: AiProvider;
  ollamaHost: string;
  ollamaModel: string;
  localAiPowerMode: LocalAiPowerMode;
  ocrLanguages: string;
  hasApiKey: boolean;
  apiKeySource: 'settings_json' | 'env' | 'none';
  maskedApiKey: string;
  settingsFilePath: string;
  defaultRootPath?: string;
  alwaysAskSaveLocation?: boolean;
}

export const DEFAULT_OLLAMA_HOST = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_MODEL = 'auto';
export const DEFAULT_OCR_LANGUAGES = 'eng+jpn+kor';

export function getSettingsDir(): string {
  const customDir = process.env.MANGA_RECAP_DATA_DIR?.trim();
  if (customDir) {
    return path.resolve(customDir);
  }
  return path.resolve(process.cwd(), 'runtime', 'data');
}

export function getSettingsFilePath(): string {
  return path.join(getSettingsDir(), 'settings.json');
}

export function maskApiKey(rawKey?: string): string {
  const clean = (rawKey || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`;
}

export function normalizeOllamaHost(raw?: string): string {
  const clean = (raw || '').trim().replace(/\/+$/, '');
  if (!clean) return DEFAULT_OLLAMA_HOST;
  if (/^https?:\/\//i.test(clean)) return clean;
  return `http://${clean}`;
}

export function readAppSettings(): LocalAppSettings {
  const filePath = getSettingsFilePath();
  try {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as LocalAppSettings;
  } catch {
    return {};
  }
}

export function writeAppSettings(patch: {
  aiProvider?: AiProvider;
  ollamaHost?: string;
  ollamaModel?: string;
  localAiPowerMode?: LocalAiPowerMode;
  ocrLanguages?: string;
  geminiApiKey?: string;
  clearApiKey?: boolean;
  defaultRootPath?: string;
  alwaysAskSaveLocation?: boolean;
}): SafeSettingsSnapshot {
  const dir = getSettingsDir();
  fs.mkdirSync(dir, { recursive: true });
  const filePath = getSettingsFilePath();

  const current = readAppSettings();
  const next: LocalAppSettings = {
    ...current,
    updatedAt: new Date().toISOString(),
  };

  if (patch.aiProvider === 'ollama' || patch.aiProvider === 'gemini') {
    next.aiProvider = patch.aiProvider;
  }

  if (typeof patch.ollamaHost === 'string' && patch.ollamaHost.trim()) {
    next.ollamaHost = normalizeOllamaHost(patch.ollamaHost);
  }

  if (typeof patch.ollamaModel === 'string' && patch.ollamaModel.trim()) {
    next.ollamaModel = patch.ollamaModel.trim();
  }

  if (
    patch.localAiPowerMode === 'cpu_eco' ||
    patch.localAiPowerMode === 'balanced_50_50' ||
    patch.localAiPowerMode === 'turbo_max'
  ) {
    next.localAiPowerMode = patch.localAiPowerMode;
  }

  if (typeof patch.ocrLanguages === 'string' && patch.ocrLanguages.trim()) {
    next.ocrLanguages = patch.ocrLanguages.trim();
  }

  if (patch.clearApiKey) {
    delete next.geminiApiKey;
  } else if (typeof patch.geminiApiKey === 'string') {
    const trimmed = patch.geminiApiKey.trim();
    if (trimmed.length > 0) {
      next.geminiApiKey = trimmed;
    }
  }

  if (typeof patch.defaultRootPath === 'string' && patch.defaultRootPath.trim()) {
    next.defaultRootPath = patch.defaultRootPath.trim();
  }

  if (typeof patch.alwaysAskSaveLocation === 'boolean') {
    next.alwaysAskSaveLocation = patch.alwaysAskSaveLocation;
  }

  fs.writeFileSync(filePath, JSON.stringify(next, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });

  return getSafeSettingsSnapshot();
}

export function getEffectiveGeminiApiKey(): string {
  const saved = readAppSettings().geminiApiKey?.trim();
  if (saved) return saved;
  return process.env.GEMINI_API_KEY?.trim() || '';
}

export function getEffectiveAiConfig(): {
  aiProvider: AiProvider;
  ollamaHost: string;
  ollamaModel: string;
  localAiPowerMode: LocalAiPowerMode;
  ocrLanguages: string;
} {
  const saved = readAppSettings();
  const envHost = process.env.OLLAMA_HOST?.trim();
  return {
    aiProvider: saved.aiProvider === 'gemini' ? 'gemini' : 'ollama',
    ollamaHost: normalizeOllamaHost(saved.ollamaHost || envHost || DEFAULT_OLLAMA_HOST),
    ollamaModel: (saved.ollamaModel || DEFAULT_OLLAMA_MODEL).trim() || DEFAULT_OLLAMA_MODEL,
    localAiPowerMode: normalizeLocalAiPowerMode(saved.localAiPowerMode),
    ocrLanguages: (saved.ocrLanguages || DEFAULT_OCR_LANGUAGES).trim() || DEFAULT_OCR_LANGUAGES,
  };
}

export function getSafeSettingsSnapshot(): SafeSettingsSnapshot {
  const saved = readAppSettings();
  const savedKey = saved.geminiApiKey?.trim() || '';
  const envKey = process.env.GEMINI_API_KEY?.trim() || '';
  const aiCfg = getEffectiveAiConfig();

  let apiKeySource: SafeSettingsSnapshot['apiKeySource'] = 'none';
  let maskedApiKey = '';

  if (savedKey) {
    apiKeySource = 'settings_json';
    maskedApiKey = maskApiKey(savedKey);
  } else if (envKey) {
    apiKeySource = 'env';
    maskedApiKey = maskApiKey(envKey);
  }

  return {
    aiProvider: aiCfg.aiProvider,
    ollamaHost: aiCfg.ollamaHost,
    ollamaModel: aiCfg.ollamaModel,
    localAiPowerMode: aiCfg.localAiPowerMode,
    ocrLanguages: aiCfg.ocrLanguages,
    hasApiKey: Boolean(savedKey || envKey),
    apiKeySource,
    maskedApiKey,
    settingsFilePath: getSettingsFilePath(),
    defaultRootPath: saved.defaultRootPath,
    alwaysAskSaveLocation: saved.alwaysAskSaveLocation,
  };
}
