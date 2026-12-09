import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { chromium } from 'playwright-core';
import {
  ensureProjectFolderTree,
  resolveProjectDiskDir,
  resolveSafeProjectImageFile,
} from './projectPaths.ts';
import {
  RAW_AUTO_SCROLL_SCRIPT,
  RAW_DOM_EXTRACT_SCRIPT,
  detectImageFormatFromBuffer,
  parseDataUrlImage,
} from './scraper.ts';

describe('projectPaths & scraper raw JS evaluation', () => {
  let tempRoot = '';

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'manga-recap-proj-'));
  });

  afterEach(() => {
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('creates images/Chuong-X and output folders and rejects path traversal', () => {
    const projectDir = resolveProjectDiskDir('manga2', tempRoot);
    const ch1 = ensureProjectFolderTree(projectDir, 1);
    const ch2 = ensureProjectFolderTree(projectDir, 2);

    assert.ok(ch1.chapterImagesDir?.endsWith(path.join('images', 'Chuong-1')));
    assert.ok(ch2.chapterImagesDir?.endsWith(path.join('images', 'Chuong-2')));
    assert.equal(fs.existsSync(ch1.outputDir), true);

    const validPath = resolveSafeProjectImageFile(
      projectDir,
      'images/Chuong-1/trang_001.jpg'
    );
    assert.ok(validPath && validPath.startsWith(projectDir));

    assert.equal(
      resolveSafeProjectImageFile(projectDir, '../../etc/passwd'),
      null
    );
    assert.equal(
      resolveSafeProjectImageFile(projectDir, 'images/Chuong-1/evil.exe'),
      null
    );
  });

  it('validates real image magic bytes and rejects HTML payloads', () => {
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]);
    const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const htmlBytes = Buffer.from('<!doctype html><html><body>Blocked</body></html>');

    assert.equal(detectImageFormatFromBuffer(pngHeader), 'png');
    assert.equal(detectImageFormatFromBuffer(jpgHeader), 'jpg');
    assert.equal(detectImageFormatFromBuffer(htmlBytes), null);

    // Build >32-byte PNG data URL
    const longPngBuf = Buffer.concat([pngHeader, Buffer.alloc(64, 1)]);
    const dataUrl = `data:image/png;base64,${longPngBuf.toString('base64')}`;
    const parsed = parseDataUrlImage(dataUrl);
    assert.ok(parsed);
    assert.equal(parsed.ext, 'png');
  });

  it('executes RAW_AUTO_SCROLL_SCRIPT & RAW_DOM_EXTRACT_SCRIPT without __name ReferenceError and captures img + canvas', async () => {
    assert.equal(RAW_AUTO_SCROLL_SCRIPT.includes('__name'), false);
    assert.equal(RAW_DOM_EXTRACT_SCRIPT.includes('__name'), false);

    const browserExe = fs.existsSync(
      '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell'
    )
      ? '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell'
      : undefined;

    const browser = await chromium.launch({
      executablePath: browserExe,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    try {
      const page = await browser.newPage();
      await page.addInitScript(
        'window.__name = window.__name || function(fn) { return fn; };'
      );

      await page.setContent(`
        <!doctype html>
        <html>
          <body style="margin:0; height:1800px;">
            <img id="panel1" src="https://example.com/chap1-page1.jpg" width="800" height="1200" />
            <canvas id="canvasPanel" width="700" height="1000"></canvas>
            <canvas id="tinyIcon" width="64" height="64"></canvas>
            <script>
              const c = document.getElementById('canvasPanel');
              const ctx = c.getContext('2d');
              ctx.fillStyle = '#e11d48';
              ctx.fillRect(0, 0, 700, 1000);
            </script>
          </body>
        </html>
      `);

      await page.evaluate(RAW_AUTO_SCROLL_SCRIPT);
      const extracted = (await page.evaluate(RAW_DOM_EXTRACT_SCRIPT)) as {
        items: Array<{ kind: string; src: string; naturalWidth: number; naturalHeight: number }>;
        taintedCanvasCount: number;
      };

      assert.equal(extracted.taintedCanvasCount, 0);
      assert.equal(extracted.items.length, 2);
      assert.equal(extracted.items[0].kind, 'img');
      assert.equal(extracted.items[0].src, 'https://example.com/chap1-page1.jpg');
      assert.equal(extracted.items[1].kind, 'canvas');
      assert.ok(extracted.items[1].src.startsWith('data:image/png;base64,'));
      const parsedCanvas = parseDataUrlImage(extracted.items[1].src);
      assert.ok(parsedCanvas && parsedCanvas.ext === 'png');
    } finally {
      await browser.close();
    }
  });
});
