import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  getEffectiveGeminiApiKey,
  getSafeSettingsSnapshot,
  getSettingsFilePath,
  maskApiKey,
  writeAppSettings,
} from './settingsStore.ts';

describe('settingsStore local settings.json', () => {
  let tempDir = '';
  let prevDataDir: string | undefined;
  let prevEnvKey: string | undefined;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manga-recap-settings-'));
    prevDataDir = process.env.MANGA_RECAP_DATA_DIR;
    prevEnvKey = process.env.GEMINI_API_KEY;
    process.env.MANGA_RECAP_DATA_DIR = tempDir;
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    if (prevDataDir === undefined) delete process.env.MANGA_RECAP_DATA_DIR;
    else process.env.MANGA_RECAP_DATA_DIR = prevDataDir;

    if (prevEnvKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevEnvKey;

    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('masks keys cleanly without exposing plaintext secrets', () => {
    assert.equal(maskApiKey(''), '');
    assert.equal(maskApiKey('short'), '••••••••');
    assert.equal(maskApiKey('AIzaSyDummyKey1234'), 'AIza••••••1234');
  });

  it('defaults to ollama Local AI and persists Ollama + optional Gemini settings cleanly', () => {
    const defaults = getSafeSettingsSnapshot();
    assert.equal(defaults.aiProvider, 'ollama');
    assert.equal(defaults.ollamaHost, 'http://127.0.0.1:11434');
    assert.equal(defaults.ollamaModel, 'auto');
    assert.equal(defaults.ocrLanguages, 'eng+jpn+kor');

    process.env.GEMINI_API_KEY = 'env-key-fallback-9999';
    const initial = getSafeSettingsSnapshot();
    assert.equal(initial.hasApiKey, true);
    assert.equal(initial.apiKeySource, 'env');
    assert.equal(getEffectiveGeminiApiKey(), 'env-key-fallback-9999');

    const saved = writeAppSettings({
      aiProvider: 'ollama',
      localAiPowerMode: 'turbo_max',
      ollamaHost: '127.0.0.1:11434',
      ollamaModel: 'qwen2.5vl:7b',
      ocrLanguages: 'eng+jpn',
      geminiApiKey: 'AIzaSyLocalCustomKey5678',
      defaultRootPath: 'D:\\MangaProjects',
      alwaysAskSaveLocation: false,
    });
    assert.equal(saved.aiProvider, 'ollama');
    assert.equal(saved.localAiPowerMode, 'turbo_max');
    assert.equal(saved.ollamaHost, 'http://127.0.0.1:11434');
    assert.equal(saved.ollamaModel, 'qwen2.5vl:7b');
    assert.equal(saved.ocrLanguages, 'eng+jpn');
    assert.equal(saved.hasApiKey, true);
    assert.equal(saved.apiKeySource, 'settings_json');
    assert.equal(saved.maskedApiKey, 'AIza••••••5678');
    assert.equal(saved.defaultRootPath, 'D:\\MangaProjects');
    assert.equal(saved.alwaysAskSaveLocation, false);
    assert.equal(fs.existsSync(getSettingsFilePath()), true);
    assert.equal(getEffectiveGeminiApiKey(), 'AIzaSyLocalCustomKey5678');

    const ecoSaved = writeAppSettings({ localAiPowerMode: 'cpu_eco' });
    assert.equal(ecoSaved.localAiPowerMode, 'cpu_eco');

    const cleared = writeAppSettings({ clearApiKey: true });
    assert.equal(cleared.apiKeySource, 'env');
    assert.equal(cleared.localAiPowerMode, 'cpu_eco');
    assert.equal(getEffectiveGeminiApiKey(), 'env-key-fallback-9999');
  });
});
