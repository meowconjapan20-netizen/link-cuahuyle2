import * as cheerio from 'cheerio';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ChapterInput, MangaImage } from '../src/types/manga.ts';
import {
  MAX_CONCURRENT_TASKS,
  MIN_MANGA_DIMENSION_PX,
  detectImageExtension,
  detectSuspectedAdOrCredit,
  formatPageFileName,
  isLikelyMangaPanel,
  resolveProjectRelativeImagePath,
  shouldFallbackToHeadlessBrowser,
  slugifyWindowsFolderName,
} from '../src/utils/mangaPipeline.ts';
import {
  ensureProjectFolderTree,
  resolveProjectDiskDir,
} from './projectPaths.ts';

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const REQUEST_HEADERS = {
  'User-Agent': DESKTOP_USER_AGENT,
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
};

/**
 * Stores authenticated cookies & referers obtained during Layer 2 headless crawling
 * so `/api/image-proxy` can bypass strict hotlink (403) protections cleanly.
 */
const domainSessionStore = new Map<
  string,
  { cookieHeader: string; referer: string; userAgent: string }
>();

export function getDomainSessionHeaders(targetOrigin: string): {
  cookieHeader?: string;
  referer?: string;
  userAgent: string;
} {
  const session = domainSessionStore.get(targetOrigin);
  return {
    cookieHeader: session?.cookieHeader,
    referer: session?.referer,
    userAgent: session?.userAgent || DESKTOP_USER_AGENT,
  };
}

/**
 * Validates public HTTP/HTTPS URLs and blocks loopback / private IP ranges (SSRF protection).
 */
export function assertSafePublicUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`URL không hợp lệ: ${rawUrl}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Chỉ hỗ trợ giao thức http:// hoặc https://');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Không cho phép truy cập địa chỉ nội bộ (SSRF protection)');
  }

  if (net.isIPv4(host)) {
    const parts = host.split('.').map(Number);
    if (
      parts[0] === 10 ||
      parts[0] === 127 ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 169 && parts[1] === 254)
    ) {
      throw new Error('Không cho phép truy cập dải IP nội bộ');
    }
  }

  return parsed;
}

export function sniffImageDimensions(
  buf: Buffer
): { width: number; height: number } | null {
  if (buf.length < 24) return null;

  // PNG
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }

  // WebP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunkType = buf.toString('ascii', 12, 16);
    if (chunkType === 'VP8 ' && buf.length >= 30) {
      return {
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff,
      };
    }
    if (chunkType === 'VP8L' && buf.length >= 25) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      return {
        width: 1 + (((b1 & 0x3f) << 8) | b0),
        height:
          1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
      };
    }
    if (chunkType === 'VP8X' && buf.length >= 30) {
      return {
        width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
        height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
      };
    }
  }

  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xc0 || marker === 0xc2) {
        return {
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
        };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const len = buf.readUInt16BE(offset + 2);
      if (len < 2) break;
      offset += 2 + len;
    }
  }

  return null;
}

const MAX_CANVAS_IMAGE_BYTES = 20 * 1024 * 1024;

export function detectImageFormatFromBuffer(
  buf: Buffer
): 'jpg' | 'png' | 'webp' | null {
  if (!buf || buf.length < 12) return null;
  // PNG
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'png';
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  // WebP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function parseDataUrlImage(dataUrl: string): {
  buffer: Buffer;
  ext: 'jpg' | 'png' | 'webp';
} | null {
  const match = /^data:image\/([a-z0-9+.-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(
    (dataUrl || '').trim()
  );
  if (!match) return null;
  const approxBytes = Math.floor((match[2].length * 3) / 4);
  if (approxBytes <= 32 || approxBytes > MAX_CANVAS_IMAGE_BYTES) {
    return null;
  }
  const buffer = Buffer.from(match[2], 'base64');
  const detected = detectImageFormatFromBuffer(buffer);
  if (!detected) return null;
  return { buffer, ext: detected };
}

export function buildProjectImageApiSrc(params: {
  projectSlug: string;
  rootPath?: string;
  localRelativePath: string;
}): string {
  const qs = new URLSearchParams({
    projectSlug: params.projectSlug,
    rel: params.localRelativePath,
  });
  if (params.rootPath) {
    qs.set('rootPath', params.rootPath);
  }
  return `/api/project-image?${qs.toString()}`;
}

function writePanelImageToProjectDisk(params: {
  projectDir: string;
  projectSlug: string;
  rootPath?: string;
  chapterNumber: number;
  savedPageIndex: number;
  buffer: Buffer;
  fallbackUrlOrMime?: string;
}): {
  localFileName: string;
  localRelativePath: string;
  localDiskPath: string;
  apiSrc: string;
} {
  const format =
    detectImageFormatFromBuffer(params.buffer) ||
    detectImageExtension(params.fallbackUrlOrMime || '');
  ensureProjectFolderTree(params.projectDir, params.chapterNumber);

  const localFileName = formatPageFileName(params.savedPageIndex, format);
  const localRelativePath = resolveProjectRelativeImagePath(
    params.chapterNumber,
    params.savedPageIndex,
    format
  );
  const localDiskPath = path.resolve(params.projectDir, localRelativePath);
  fs.mkdirSync(path.dirname(localDiskPath), { recursive: true });
  fs.writeFileSync(localDiskPath, params.buffer);

  return {
    localFileName,
    localRelativePath,
    localDiskPath,
    apiSrc: buildProjectImageApiSrc({
      projectSlug: params.projectSlug,
      rootPath: params.rootPath,
      localRelativePath,
    }),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function downloadRemoteImageBuffer(
  imageUrl: string,
  referer: string,
  cookieHeader?: string
): Promise<{ buffer: Buffer; format: 'jpg' | 'png' | 'webp' } | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const headers: Record<string, string> = {
      ...REQUEST_HEADERS,
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      Referer: referer,
    };
    if (cookieHeader) {
      headers.Cookie = cookieHeader;
    }
    const res = await fetch(imageUrl, {
      headers,
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return null;

    const buf = Buffer.from(await res.arrayBuffer());
    const format = detectImageFormatFromBuffer(buf);
    if (!format) return null;
    return { buffer: buf, format };
  } catch {
    return null;
  }
}

function findHeadlessBrowserExecutable(): {
  executablePath?: string;
  label: string;
} {
  const localAppData = process.env.LOCALAPPDATA || '';
  const edgeWindowsPaths = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    localAppData
      ? path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
      : '',
  ].filter(Boolean);

  const chromeWindowsPaths = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    localAppData
      ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')
      : '',
  ].filter(Boolean);

  if (process.env.CHROME_EXECUTABLE_PATH && fs.existsSync(process.env.CHROME_EXECUTABLE_PATH)) {
    return {
      executablePath: process.env.CHROME_EXECUTABLE_PATH,
      label: 'Trình duyệt tùy chỉnh (CHROME_EXECUTABLE_PATH)',
    };
  }

  for (const exe of edgeWindowsPaths) {
    if (fs.existsSync(exe)) {
      return { executablePath: exe, label: 'Microsoft Edge (Có sẵn trên Windows 11)' };
    }
  }

  for (const exe of chromeWindowsPaths) {
    if (fs.existsSync(exe)) {
      return { executablePath: exe, label: 'Google Chrome hệ thống' };
    }
  }

  const unixCandidates = [
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/microsoft-edge',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];

  for (const exe of unixCandidates) {
    if (fs.existsSync(exe)) {
      return { executablePath: exe, label: 'Chromium hệ thống' };
    }
  }

  if (process.platform === 'win32') {
    return { label: 'Microsoft Edge (channel: msedge)' };
  }
  return { label: 'Chromium mặc định' };
}

export function getBrowserRuntimeInfo(): { label: string } {
  const info = findHeadlessBrowserExecutable();
  return { label: info.label };
}

async function launchHeadlessBrowser() {
  const launchArgs = ['--no-sandbox', '--disable-setuid-sandbox'];
  const detected = findHeadlessBrowserExecutable();

  if (detected.executablePath) {
    return chromium.launch({
      executablePath: detected.executablePath,
      headless: true,
      args: launchArgs,
    });
  }

  if (process.platform === 'win32') {
    try {
      return await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: launchArgs,
      });
    } catch {
      try {
        return await chromium.launch({
          channel: 'chrome',
          headless: true,
          args: launchArgs,
        });
      } catch {
        // fall through to default
      }
    }
  }

  return chromium.launch({
    headless: true,
    args: launchArgs,
  });
}

/**
 * Layer 1: Fast Static HTML Parser
 * Scans data-src, data-sv1, data-sv2, data-original, data-lazy-src, data-cdn, src
 * with domain Referer & Vietnamese Accept-Language headers.
 */
async function scrapeLayer1StaticHtml(
  safeUrl: URL
): Promise<{
  html: string;
  candidates: Array<{
    url: string;
    alt: string;
    attrWidth?: number;
    attrHeight?: number;
  }>;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  const response = await fetch(safeUrl.toString(), {
    headers: {
      ...REQUEST_HEADERS,
      Referer: safeUrl.origin + '/',
    },
    signal: controller.signal,
  });
  clearTimeout(timeout);

  if (!response.ok) {
    throw new Error(
      `Trang truyện trả về HTTP ${response.status} (${response.statusText})`
    );
  }

  const html = await response.text();
  const $ = cheerio.load(html);

  const readerSelectors = [
    '.reading-detail img',
    '.page-chapter img',
    '.chapter-content img',
    '#chapter-content img',
    '.read-content img',
    '.vung_doc img',
    '.container-chapter-reader img',
    '.mw-reader img',
    'article img',
    'main img',
  ];

  let imgNodes = $(readerSelectors.join(', '));
  if (imgNodes.length === 0) {
    imgNodes = $('img');
  }

  const candidates: Array<{
    url: string;
    alt: string;
    attrWidth?: number;
    attrHeight?: number;
  }> = [];
  const seenUrls = new Set<string>();

  imgNodes.each((_, el) => {
    const node = $(el);
    const attrKeys = [
      'data-src',
      'data-sv1',
      'data-sv2',
      'data-original',
      'data-lazy-src',
      'data-cdn',
      'src',
    ];

    let pickedSrc = '';
    for (const key of attrKeys) {
      const val = (node.attr(key) || '').trim();
      if (
        val &&
        !val.startsWith('data:') &&
        !val.toLowerCase().includes('placeholder') &&
        !val.toLowerCase().includes('loading.gif')
      ) {
        pickedSrc = val;
        break;
      }
    }

    if (!pickedSrc) return;

    let resolvedUrl: string;
    try {
      resolvedUrl = new URL(pickedSrc, safeUrl.toString()).toString();
    } catch {
      return;
    }

    if (seenUrls.has(resolvedUrl)) return;

    const alt = (node.attr('alt') || '').trim();
    const attrW = Number.parseInt(node.attr('width') || '', 10);
    const attrH = Number.parseInt(node.attr('height') || '', 10);

    if (
      !isLikelyMangaPanel({
        src: resolvedUrl,
        alt,
        width: Number.isFinite(attrW) ? attrW : undefined,
        height: Number.isFinite(attrH) ? attrH : undefined,
      })
    ) {
      return;
    }

    seenUrls.add(resolvedUrl);
    candidates.push({
      url: resolvedUrl,
      alt,
      attrWidth: Number.isFinite(attrW) ? attrW : undefined,
      attrHeight: Number.isFinite(attrH) ? attrH : undefined,
    });
  });

  return { html, candidates };
}

/**
 * Pure raw JavaScript strings evaluated inside Playwright browser context.
 * Using raw JS strings avoids esbuild/tsx inserting TypeScript helpers (`__name(...)`)
 * into serialized functions, completely preventing `ReferenceError: __name is not defined`.
 */
export const RAW_AUTO_SCROLL_SCRIPT = `(async () => {
  const step = 600;
  const delay = function(ms) { return new Promise(function(resolve) { setTimeout(resolve, ms); }); };
  let currentY = 0;
  const maxSteps = 80;
  for (let i = 0; i < maxSteps; i++) {
    const totalHeight = Math.max(
      document.body ? document.body.scrollHeight : 0,
      document.documentElement ? document.documentElement.scrollHeight : 0
    );
    window.scrollTo(0, currentY);
    await delay(220);
    currentY += step;
    if (currentY >= totalHeight) {
      window.scrollTo(0, totalHeight);
      await delay(500);
      break;
    }
  }
})()`;

export const RAW_DOM_EXTRACT_SCRIPT = `(async () => {
  const nodes = Array.from(document.querySelectorAll('img, canvas'));
  const items = [];
  let taintedCanvasCount = 0;

  const blobToDataUrl = async function(blobUrl) {
    try {
      const resp = await fetch(blobUrl);
      const blob = await resp.blob();
      return await new Promise(function(resolve) {
        const reader = new FileReader();
        reader.onloadend = function() {
          resolve(typeof reader.result === 'string' ? reader.result : '');
        };
        reader.onerror = function() { resolve(''); };
        reader.readAsDataURL(blob);
      });
    } catch (e) {
      return '';
    }
  };

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const tag = (node.tagName || '').toUpperCase();
    const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : { width: 0, height: 0 };

    if (tag === 'IMG') {
      const currentSrc = node.currentSrc || node.getAttribute('src') || '';
      const dataSrc =
        node.getAttribute('data-src') ||
        node.getAttribute('data-sv1') ||
        node.getAttribute('data-sv2') ||
        node.getAttribute('data-original') ||
        node.getAttribute('data-lazy-src') ||
        node.getAttribute('data-cdn') ||
        node.getAttribute('data-mw-img-fallback') ||
        '';

      let chosen =
        currentSrc &&
        currentSrc.toLowerCase().indexOf('placeholder') === -1 &&
        currentSrc.indexOf('data:') !== 0
          ? currentSrc
          : dataSrc;

      if (chosen && chosen.indexOf('blob:') === 0) {
        const converted = await blobToDataUrl(chosen);
        if (converted) {
          items.push({
            kind: 'canvas',
            src: converted,
            alt: node.getAttribute('alt') || '',
            naturalWidth: node.naturalWidth || Math.round(rect.width) || 0,
            naturalHeight: node.naturalHeight || Math.round(rect.height) || 0,
          });
          continue;
        }
      }

      items.push({
        kind: 'img',
        src: chosen || '',
        alt: node.getAttribute('alt') || '',
        naturalWidth: node.naturalWidth || Math.round(rect.width) || 0,
        naturalHeight: node.naturalHeight || Math.round(rect.height) || 0,
      });
    } else if (tag === 'CANVAS') {
      const w = node.width || Math.round(rect.width) || 0;
      const h = node.height || Math.round(rect.height) || 0;
      if (w < 300 || h < 300) continue;
      try {
        const dataUrl = node.toDataURL('image/png');
        if (dataUrl && dataUrl.indexOf('data:image/') === 0 && dataUrl.length > 256) {
          items.push({
            kind: 'canvas',
            src: dataUrl,
            alt: node.getAttribute('aria-label') || 'Trang truyện Canvas',
            naturalWidth: w,
            naturalHeight: h,
          });
        }
      } catch (err) {
        taintedCanvasCount += 1;
      }
    }
  }

  return { items: items, taintedCanvasCount: taintedCanvasCount };
})()`;

interface ExtractedDomPayload {
  items: Array<{
    kind: 'img' | 'canvas';
    src: string;
    alt: string;
    naturalWidth: number;
    naturalHeight: number;
  }>;
  taintedCanvasCount: number;
}

/**
 * Layer 2: Headless Browser Dynamic Reader Fallback (Edge/Chrome/Chromium)
 * - Uses addInitScript + raw JS evaluation strings so tsx/esbuild `__name` never breaks `page.evaluate`
 * - Auto-scrolls smoothly in 600px steps to trigger all lazy-load panels
 * - Supports both `<img>` (including blob:) and `<canvas>` readers, with clear DRM diagnostics
 * - Downloads every valid image directly to `<projectDir>/images/Chuong-X/trang_001.jpg`
 */
async function scrapeLayer2HeadlessBrowser(
  safeUrl: URL,
  chapter: ChapterInput,
  projectDir: string,
  projectSlug: string,
  rootPath?: string
): Promise<MangaImage[]> {
  const browser = await launchHeadlessBrowser();

  try {
    const context = await browser.newContext({
      userAgent: DESKTOP_USER_AGENT,
      viewport: { width: 1280, height: 900 },
      locale: 'vi-VN',
      extraHTTPHeaders: {
        'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8',
      },
    });

    const page = await context.newPage();
    // Defense-in-depth against esbuild/tsx __name helper injection in browser page context
    await page.addInitScript(
      'window.__name = window.__name || function(fn) { return fn; };'
    );

    await page.goto(safeUrl.toString(), {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForTimeout(1400);

    // Smooth auto-scroll via raw JS string
    await page.evaluate(RAW_AUTO_SCROLL_SCRIPT);

    // Wait briefly for trailing lazy images or canvas draws to finish
    await page.waitForTimeout(900);

    const extractedPayload = (await page.evaluate(
      RAW_DOM_EXTRACT_SCRIPT
    )) as ExtractedDomPayload;

    const extracted = Array.isArray(extractedPayload?.items)
      ? extractedPayload.items
      : [];
    const taintedCanvasCount = Number(
      extractedPayload?.taintedCanvasCount || 0
    );

    // Save authenticated cookies per origin for image proxy & local downloads
    const cookies = await context.cookies();
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    domainSessionStore.set(safeUrl.origin, {
      cookieHeader,
      referer: safeUrl.toString(),
      userAgent: DESKTOP_USER_AGENT,
    });

    const uniquePanels: Array<{
      kind: 'img' | 'canvas';
      url: string;
      alt: string;
      width: number;
      height: number;
    }> = [];
    const seen = new Set<string>();

    for (const item of extracted) {
      if (!item.src) continue;

      if (item.kind === 'canvas') {
        if (!item.src.startsWith('data:image/')) continue;
        if (seen.has(item.src)) continue;
        if (
          item.naturalWidth > 0 &&
          item.naturalHeight > 0 &&
          (item.naturalWidth < MIN_MANGA_DIMENSION_PX ||
            item.naturalHeight < MIN_MANGA_DIMENSION_PX)
        ) {
          continue;
        }
        seen.add(item.src);
        uniquePanels.push({
          kind: 'canvas',
          url: item.src,
          alt: item.alt || 'Canvas manga page',
          width: item.naturalWidth || 900,
          height: item.naturalHeight || 1400,
        });
        continue;
      }

      if (item.src.startsWith('data:') || item.src.startsWith('blob:')) continue;
      let resolved: string;
      try {
        resolved = new URL(item.src, safeUrl.toString()).toString();
      } catch {
        continue;
      }
      if (seen.has(resolved)) continue;

      if (
        !isLikelyMangaPanel({
          src: resolved,
          alt: item.alt,
          width: item.naturalWidth || undefined,
          height: item.naturalHeight || undefined,
        })
      ) {
        continue;
      }

      if (
        item.naturalWidth > 0 &&
        item.naturalHeight > 0 &&
        (item.naturalWidth < MIN_MANGA_DIMENSION_PX ||
          item.naturalHeight < MIN_MANGA_DIMENSION_PX)
      ) {
        continue;
      }

      seen.add(resolved);
      uniquePanels.push({
        kind: 'img',
        url: resolved,
        alt: item.alt,
        width: item.naturalWidth || 900,
        height: item.naturalHeight || 1400,
      });
    }

    if (uniquePanels.length === 0 && taintedCanvasCount > 0) {
      throw new Error(
        `Trang truyện này dùng ${taintedCanvasCount} thẻ <canvas> có cơ chế chống sao chép DRM / khóa Cross-Origin (ví dụ MangaPlus), trình duyệt không được phép trích xuất dữ liệu ảnh.`
      );
    }

    // Download & persist real images into `<projectDir>/images/Chuong-<N>/trang_001.jpg`
    const results: MangaImage[] = [];
    for (let i = 0; i < uniquePanels.length; i += MAX_CONCURRENT_TASKS) {
      const batch = uniquePanels.slice(i, i + MAX_CONCURRENT_TASKS);
      const processed = await Promise.all(
        batch.map(async (item) => {
          let imageBuffer: Buffer | null = null;
          let fallbackMimeOrUrl = item.url;

          if (item.kind === 'canvas') {
            const parsed = parseDataUrlImage(item.url);
            if (!parsed) return null;
            imageBuffer = parsed.buffer;
            fallbackMimeOrUrl = `image/${parsed.ext}`;
          } else {
            try {
              const imgRes = await context.request.get(item.url, {
                headers: {
                  Referer: safeUrl.toString(),
                  'User-Agent': DESKTOP_USER_AGENT,
                },
                timeout: 15000,
              });
              if (imgRes.ok()) {
                const body = await imgRes.body();
                if (detectImageFormatFromBuffer(body)) {
                  imageBuffer = body;
                }
              }
            } catch {
              // Fallback to fetch with session cookies below
            }

            if (!imageBuffer) {
              const fetched = await downloadRemoteImageBuffer(
                item.url,
                safeUrl.toString(),
                cookieHeader
              );
              if (fetched) {
                imageBuffer = fetched.buffer;
              }
            }
          }

          if (imageBuffer) {
            const dims = sniffImageDimensions(imageBuffer);
            if (
              dims &&
              (dims.width < MIN_MANGA_DIMENSION_PX ||
                dims.height < MIN_MANGA_DIMENSION_PX)
            ) {
              return null;
            }
            if (dims) {
              item.width = dims.width;
              item.height = dims.height;
            }
          }

          return {
            item,
            imageBuffer,
            fallbackMimeOrUrl,
          };
        })
      );

      for (const entry of processed) {
        if (!entry) continue;
        const savedPageIndex = results.length;
        const { item, imageBuffer, fallbackMimeOrUrl } = entry;

        let localFileName: string | undefined;
        let localRelativePath: string | undefined;
        let localDiskPath: string | undefined;
        let displaySrc: string;

        if (imageBuffer) {
          const saved = writePanelImageToProjectDisk({
            projectDir,
            projectSlug,
            rootPath,
            chapterNumber: chapter.chapterNumber,
            savedPageIndex,
            buffer: imageBuffer,
            fallbackUrlOrMime: fallbackMimeOrUrl,
          });
          localFileName = saved.localFileName;
          localRelativePath = saved.localRelativePath;
          localDiskPath = saved.localDiskPath;
          displaySrc = saved.apiSrc;
        } else if (item.kind === 'img') {
          displaySrc = `/api/image-proxy?url=${encodeURIComponent(
            item.url
          )}&referer=${encodeURIComponent(safeUrl.toString())}`;
        } else {
          continue;
        }

        const adCheck = detectSuspectedAdOrCredit({
          src: item.kind === 'canvas' ? localFileName || 'canvas.png' : item.url,
          alt: item.alt,
          width: item.width,
          height: item.height,
        });

        results.push({
          id: `${chapter.id}-p${savedPageIndex + 1}`,
          chapterId: chapter.id,
          chapterNumber: chapter.chapterNumber,
          chapterTitle: chapter.title,
          pageIndex: savedPageIndex,
          src: displaySrc,
          originalUrl:
            item.kind === 'canvas' ? localRelativePath || 'canvas://rendered' : item.url,
          localFileName,
          localRelativePath,
          localDiskPath,
          width: item.width,
          height: item.height,
          checked: true,
          isSuspectedAd: adCheck.isSuspectedAd,
          adReason: adCheck.reason,
          sourceLabel: `Trang ${String(savedPageIndex + 1).padStart(2, '0')} · ${item.width}×${item.height}px (${item.kind === 'canvas' ? 'Canvas' : 'Trình duyệt động'})`,
        });
      }

      if (i + MAX_CONCURRENT_TASKS < uniquePanels.length) {
        await sleep(150);
      }
    }

    return results;
  } finally {
    await browser.close();
  }
}

/**
 * 2-Layer Hybrid Smart Crawler:
 * - Layer 1: Fast Cheerio HTML parser + real image download into `<projectDir>/images/Chuong-X/trang_001.jpg`
 * - Layer 2: Automatic Headless Edge/Chromium Auto-Scroll + Canvas fallback for dynamic JS readers
 */
export async function scrapeSingleChapter(
  chapter: ChapterInput,
  projectSlug?: string,
  rootPath?: string
): Promise<{
  images: MangaImage[];
  crawlerLayer: 'html_fast' | 'headless_browser';
  projectDir: string;
}> {
  const safeUrl = assertSafePublicUrl(chapter.url);
  const safeSlug = slugifyWindowsFolderName(projectSlug || 'Du-An-Recap-Moi');
  const projectDir = resolveProjectDiskDir(safeSlug, rootPath);
  ensureProjectFolderTree(projectDir, chapter.chapterNumber);

  let html = '';
  let layer1Candidates: Array<{
    url: string;
    alt: string;
    attrWidth?: number;
    attrHeight?: number;
  }> = [];

  try {
    const l1 = await scrapeLayer1StaticHtml(safeUrl);
    html = l1.html;
    layer1Candidates = l1.candidates;
  } catch {
    // If Layer 1 gets blocked (e.g. 403/CF challenge), fall back immediately to Layer 2 Headless Browser
    const layer2Images = await scrapeLayer2HeadlessBrowser(
      safeUrl,
      chapter,
      projectDir,
      safeSlug,
      rootPath
    );
    return {
      images: layer2Images,
      crawlerLayer: 'headless_browser',
      projectDir,
    };
  }

  if (shouldFallbackToHeadlessBrowser(html, layer1Candidates.length)) {
    const layer2Images = await scrapeLayer2HeadlessBrowser(
      safeUrl,
      chapter,
      projectDir,
      safeSlug,
      rootPath
    );
    return {
      images: layer2Images,
      crawlerLayer: 'headless_browser',
      projectDir,
    };
  }

  // Layer 1 succeeded on static HTML reader -> Download real images to `<projectDir>/images/Chuong-X/trang_001.jpg`
  const results: MangaImage[] = [];
  for (let i = 0; i < layer1Candidates.length; i += MAX_CONCURRENT_TASKS) {
    const batch = layer1Candidates.slice(i, i + MAX_CONCURRENT_TASKS);
    const downloadedBatch = await Promise.all(
      batch.map(async (item) => {
        const downloaded = await downloadRemoteImageBuffer(
          item.url,
          safeUrl.origin + '/'
        );
        if (!downloaded) return null;

        const dims = sniffImageDimensions(downloaded.buffer);
        const width = dims?.width || item.attrWidth || 900;
        const height = dims?.height || item.attrHeight || 1400;

        if (
          dims &&
          (dims.width < MIN_MANGA_DIMENSION_PX ||
            dims.height < MIN_MANGA_DIMENSION_PX)
        ) {
          return null;
        }

        return {
          item,
          buffer: downloaded.buffer,
          width,
          height,
        };
      })
    );

    for (const entry of downloadedBatch) {
      if (!entry) continue;
      const savedPageIndex = results.length;
      const saved = writePanelImageToProjectDisk({
        projectDir,
        projectSlug: safeSlug,
        rootPath,
        chapterNumber: chapter.chapterNumber,
        savedPageIndex,
        buffer: entry.buffer,
        fallbackUrlOrMime: entry.item.url,
      });

      const adCheck = detectSuspectedAdOrCredit({
        src: entry.item.url,
        alt: entry.item.alt,
        width: entry.width,
        height: entry.height,
      });

      results.push({
        id: `${chapter.id}-p${savedPageIndex + 1}`,
        chapterId: chapter.id,
        chapterNumber: chapter.chapterNumber,
        chapterTitle: chapter.title,
        pageIndex: savedPageIndex,
        src: saved.apiSrc,
        originalUrl: entry.item.url,
        localFileName: saved.localFileName,
        localRelativePath: saved.localRelativePath,
        localDiskPath: saved.localDiskPath,
        width: entry.width,
        height: entry.height,
        checked: true,
        isSuspectedAd: adCheck.isSuspectedAd,
        adReason: adCheck.reason,
        sourceLabel: `Trang ${String(savedPageIndex + 1).padStart(2, '0')} · ${entry.width}×${entry.height}px`,
      });
    }

    if (i + MAX_CONCURRENT_TASKS < layer1Candidates.length) {
      await sleep(150);
    }
  }

  // If all Layer 1 downloads failed (hotlink 403/JS protection) or turned out <300px, escalate to Layer 2
  if (results.length === 0) {
    const layer2Images = await scrapeLayer2HeadlessBrowser(
      safeUrl,
      chapter,
      projectDir,
      safeSlug,
      rootPath
    );
    return {
      images: layer2Images,
      crawlerLayer: 'headless_browser',
      projectDir,
    };
  }

  return {
    images: results,
    crawlerLayer: 'html_fast',
    projectDir,
  };
}
