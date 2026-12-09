import test from 'node:test';
import assert from 'node:assert/strict';
import type { GoogleGenAI } from '@google/genai';
import {
  GEMINI_MODEL_CHAIN,
  generateContentWithRetry,
  isTransientGeminiError,
} from './geminiService.ts';
import { buildZipBuffer } from './zipArchive.ts';

test('GEMINI_MODEL_CHAIN prioritizes gemini-2.5-flash with automatic fallback chain', () => {
  assert.equal(GEMINI_MODEL_CHAIN[0], 'gemini-2.5-flash');
  assert.ok(GEMINI_MODEL_CHAIN.length >= 2);
});

test('isTransientGeminiError detects 503 UNAVAILABLE, 429, and network issues', () => {
  assert.equal(isTransientGeminiError(new Error('503 UNAVAILABLE: Model overloaded')), true);
  assert.equal(isTransientGeminiError(new Error('429 RESOURCE_EXHAUSTED')), true);
  assert.equal(isTransientGeminiError(new Error('fetch failed ECONNRESET')), true);
  assert.equal(isTransientGeminiError(new Error('400 INVALID_ARGUMENT')), false);
});

test('generateContentWithRetry retries up to 4 times (3-8s backoff) on 503 and falls back across models', async () => {
  const attemptedModels: string[] = [];
  const recordedDelays: number[] = [];

  const mockAi = {
    models: {
      generateContent: async (params: { model: string }) => {
        attemptedModels.push(params.model);
        if (params.model === GEMINI_MODEL_CHAIN[0]) {
          throw new Error('503 UNAVAILABLE');
        }
        return { text: '{"ok":true}' };
      },
    },
  } as unknown as GoogleGenAI;

  const res = await generateContentWithRetry(
    mockAi,
    (model) => ({ model, contents: 'hello' }),
    {
      sleepFn: async (ms) => {
        recordedDelays.push(ms);
      },
    }
  );

  assert.equal(res.text, '{"ok":true}');
  // 1 initial + 4 retries on primary model = 5 attempts before falling back to model #2
  assert.equal(
    attemptedModels.filter((m) => m === GEMINI_MODEL_CHAIN[0]).length,
    5
  );
  assert.equal(attemptedModels[attemptedModels.length - 1], GEMINI_MODEL_CHAIN[1]);
  assert.equal(recordedDelays.length, 4);
  for (const delay of recordedDelays) {
    assert.ok(delay >= 3000 && delay <= 8000);
  }
});

test('generateContentWithRetry fails fast on non-transient errors without spurious retries', async () => {
  let calls = 0;
  const mockAi = {
    models: {
      generateContent: async () => {
        calls += 1;
        throw new Error('400 INVALID_ARGUMENT: bad image');
      },
    },
  } as unknown as GoogleGenAI;

  await assert.rejects(
    () =>
      generateContentWithRetry(
        mockAi,
        (model) => ({ model, contents: 'hello' }),
        { sleepFn: async () => {} }
      ),
    /400 INVALID_ARGUMENT/
  );
  assert.equal(calls, 1);
});

test('buildZipBuffer produces valid PKZIP headers and payload slices', () => {
  const zip = buildZipBuffer([
    { name: 'Chuong-1/trang_001.jpg', data: Buffer.from('IMG_ONE_DATA') },
    { name: 'Chuong-2/trang_002.png', data: Buffer.from('IMG_TWO_DATA') },
  ]);

  // Local file header signature PK\x03\x04
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  // End of central directory signature PK\x05\x06 at the end (no comment)
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), 2);
  assert.ok(zip.includes(Buffer.from('Chuong-1/trang_001.jpg')));
  assert.ok(zip.includes(Buffer.from('IMG_TWO_DATA')));
});
