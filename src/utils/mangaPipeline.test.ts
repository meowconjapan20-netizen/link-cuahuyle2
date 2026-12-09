import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ChunkedImageCache,
  buildHardwareFfmpegArgs,
  detectImageExtension,
  detectSuspectedAdOrCredit,
  extractChapterNumber,
  filterApprovedImages,
  formatChapterFolderName,
  formatPageFileName,
  getPerformanceGuardrailConfig,
  isLikelyMangaPanel,
  joinProjectPath,
  resolveProjectRelativeImagePath,
  selectMotionPreset,
  shouldFallbackToHeadlessBrowser,
  slugifyWindowsFolderName,
  sortChaptersByNumber,
  syncSceneTimings,
  validateSceneMapping,
} from './mangaPipeline';
import { computeMotionTransform } from './motionEngine';
import {
  ChapterInput,
  HardwareEncoderType,
  MangaImage,
  MotionPreset,
  PerformanceMode,
  SceneMood,
} from '../types/manga';

test('slugifyWindowsFolderName creates valid Windows folder names from Vietnamese titles', () => {
  assert.equal(
    slugifyWindowsFolderName('Đồ Đệ Của Ta Đều Là Đại Phản Phái!'),
    'Do-De-Cua-Ta-Deu-La-Dai-Phan-Phai'
  );
  assert.equal(
    slugifyWindowsFolderName('Cẩn Thận: Bị Mộng Ma Ăn Mất? *2026*'),
    'Can-Than-Bi-Mong-Ma-An-Mat-2026'
  );
  assert.equal(
    joinProjectPath('D:\\MangaRecapProjects', 'Do-De-Cua-Ta'),
    'D:\\MangaRecapProjects\\Do-De-Cua-Ta'
  );
});

test('extractChapterNumber parses manwa.vn and common chapter URL formats', () => {
  assert.equal(
    extractChapterNumber('https://manwa.vn/can-than-bi-mong-ma-an-mat-p2857-chapter1'),
    1
  );
  assert.equal(
    extractChapterNumber('https://manwa.vn/can-than-bi-mong-ma-an-mat-p2857-chapter12'),
    12
  );
  assert.equal(extractChapterNumber('https://example.com/truyen/chuong-4.5/'), 4.5);
  assert.equal(extractChapterNumber('Chương 23: Hồi kết'), 23);
});

test('sortChaptersByNumber orders chapters sequentially and normalizes order index', () => {
  const input: ChapterInput[] = [
    { id: 'c3', url: 'https://site/chapter3', chapterNumber: 3, title: 'Chương 3', order: 0, status: 'pending' },
    { id: 'c1', url: 'https://site/chapter1', chapterNumber: 1, title: 'Chương 1', order: 1, status: 'pending' },
    { id: 'c2', url: 'https://site/chapter2', chapterNumber: 2, title: 'Chương 2', order: 2, status: 'pending' },
  ];
  const sorted = sortChaptersByNumber(input);
  assert.deepEqual(sorted.map((c) => c.chapterNumber), [1, 2, 3]);
  assert.deepEqual(sorted.map((c) => c.order), [0, 1, 2]);
});

test('isLikelyMangaPanel filters out placeholder.png, loading.gif, <300px icons, avatars, and keeps panels', () => {
  assert.equal(
    isLikelyMangaPanel({ src: 'https://manwa.vn/uploads/page-01.jpg', width: 800, height: 2400 }),
    true
  );
  assert.equal(
    isLikelyMangaPanel({ src: 'https://manwa.vn/themes/desktop/images/placeholder.png', width: 800, height: 1200 }),
    false
  );
  assert.equal(
    isLikelyMangaPanel({ src: 'https://manwa.vn/uploads/small-icon.png', width: 120, height: 120 }),
    false
  );
  assert.equal(
    isLikelyMangaPanel({ src: 'https://manwa.vn/assets/user-avatar.jpg', width: 400, height: 400 }),
    false
  );
});

test('shouldFallbackToHeadlessBrowser detects manwa.vn dynamic mw-reader and empty Layer 1 results', () => {
  assert.equal(
    shouldFallbackToHeadlessBrowser(
      '<body class="mw mw-reader"><img data-mw-img-fallback="/themes/desktop/images/placeholder.png" src="/themes/desktop/images/placeholder.png"></body>',
      1
    ),
    true
  );
  assert.equal(
    shouldFallbackToHeadlessBrowser(
      '<div class="reading-detail"><img data-src="https://cdn.hinettruyen.com/1.jpg"></div>',
      0
    ),
    true
  );
  assert.equal(
    shouldFallbackToHeadlessBrowser(
      '<div class="reading-detail"><img data-src="https://cdn.hinettruyen.com/1.jpg"></div>',
      12
    ),
    false
  );
});

test('detectSuspectedAdOrCredit flags scanlation credit banners', () => {
  const res = detectSuspectedAdOrCredit({
    src: '/src/assets/images/webtoon_credit_banner_ad.jpg',
    alt: 'VIP Group Scanlation Credit',
    width: 1200,
    height: 900,
  });
  assert.equal(res.isSuspectedAd, true);
});

test('filterApprovedImages strictly excludes unchecked images from AI and video pipeline', () => {
  const images: MangaImage[] = [
    {
      id: 'img-1',
      chapterId: 'ch-1',
      chapterNumber: 1,
      chapterTitle: 'Chương 1',
      pageIndex: 0,
      src: '/a.jpg',
      originalUrl: '/a.jpg',
      width: 800,
      height: 1200,
      checked: true,
    },
    {
      id: 'img-ad',
      chapterId: 'ch-1',
      chapterNumber: 1,
      chapterTitle: 'Chương 1',
      pageIndex: 1,
      src: '/ad.jpg',
      originalUrl: '/ad.jpg',
      width: 1200,
      height: 900,
      checked: false,
    },
  ];
  const approved = filterApprovedImages(images);
  assert.equal(approved.length, 1);
  assert.equal(approved[0].id, 'img-1');
});

test('validateSceneMapping enforces strict 1-to-1 image_id mapping and rejects excluded images', () => {
  const approved: MangaImage[] = [
    {
      id: 'img-1',
      chapterId: 'ch-1',
      chapterNumber: 1,
      chapterTitle: 'Chương 1',
      pageIndex: 0,
      src: '/a.jpg',
      originalUrl: '/a.jpg',
      width: 800,
      height: 1600,
      checked: true,
    },
    {
      id: 'img-2',
      chapterId: 'ch-2',
      chapterNumber: 2,
      chapterTitle: 'Chương 2',
      pageIndex: 0,
      src: '/b.jpg',
      originalUrl: '/b.jpg',
      width: 1600,
      height: 900,
      checked: true,
    },
  ];

  const scenes = validateSceneMapping(
    [
      { image_id: 'img-excluded', narration_text: 'Should be dropped', mood: SceneMood.CALM },
      { image_id: 'img-1', narration_text: 'Mở đầu trên sân thượng Seoul.', mood: SceneMood.TENSE },
      { image_id: 'img-2', narration_text: 'Nhân vật tung nhát chém quyết định.', mood: SceneMood.ACTION_CLIMAX },
    ],
    approved
  );

  assert.equal(scenes.length, 2);
  assert.deepEqual(scenes.map((s) => s.image_id), ['img-1', 'img-2']);
  assert.equal(scenes[0].motionPreset, MotionPreset.VERTICAL_PAN_ZOOM);
  assert.equal(scenes[1].motionPreset, MotionPreset.IMPACT_ZOOM_SHAKE);
});

test('syncSceneTimings guarantees exact millisecond audio-visual duration match', () => {
  const approved: MangaImage[] = [
    {
      id: 'img-1',
      chapterId: 'ch-1',
      chapterNumber: 1,
      chapterTitle: 'Chương 1',
      pageIndex: 0,
      src: '/a.jpg',
      originalUrl: '/a.jpg',
      width: 800,
      height: 1200,
      checked: true,
    },
    {
      id: 'img-2',
      chapterId: 'ch-1',
      chapterNumber: 1,
      chapterTitle: 'Chương 1',
      pageIndex: 1,
      src: '/b.jpg',
      originalUrl: '/b.jpg',
      width: 1200,
      height: 900,
      checked: true,
    },
  ];

  const scenes = validateSceneMapping(
    [
      { image_id: 'img-1', narration_text: 'Cảnh 1' },
      { image_id: 'img-2', narration_text: 'Cảnh 2' },
    ],
    approved
  );
  scenes[0].audioDurationMs = 4320;
  scenes[1].audioDurationMs = 5180;

  const result = syncSceneTimings(scenes);
  assert.equal(result.scenes[0].startMs, 0);
  assert.equal(result.scenes[0].endMs, 4320);
  assert.equal(result.scenes[0].durationMs, 4320);
  assert.equal(result.scenes[1].startMs, 4320);
  assert.equal(result.scenes[1].endMs, 9500);
  assert.equal(result.totalDurationMs, 9500);
});

test('selectMotionPreset and computeMotionTransform never produce static frames', () => {
  const tallPreset = selectMotionPreset(800, 2000, SceneMood.CALM, 0);
  assert.equal(tallPreset, MotionPreset.VERTICAL_PAN_ZOOM);

  const start = computeMotionTransform(tallPreset, 0, SceneMood.CALM, 0);
  const end = computeMotionTransform(tallPreset, 1, SceneMood.CALM, 4000);
  assert.notEqual(start.scale, end.scale);
  assert.notEqual(start.panYNorm, end.panYNorm);

  const widePreset = selectMotionPreset(1600, 900, SceneMood.CALM, 0);
  const wStart = computeMotionTransform(widePreset, 0, SceneMood.CALM, 0);
  const wEnd = computeMotionTransform(widePreset, 1, SceneMood.CALM, 4000);
  assert.ok(wStart.scale !== wEnd.scale || wStart.panXNorm !== wEnd.panXNorm);
});

test('ChunkedImageCache strictly caps memory at 3 images and invokes eviction cleanup', () => {
  const evicted: string[] = [];
  const cache = new ChunkedImageCache<string>(3, (key) => {
    evicted.push(key);
  });

  cache.set('img-1', 'blob:1');
  cache.set('img-2', 'blob:2');
  cache.set('img-3', 'blob:3');
  assert.equal(cache.size, 3);
  assert.deepEqual(evicted, []);

  cache.set('img-4', 'blob:4');
  assert.equal(cache.size, 3);
  assert.deepEqual(evicted, ['img-1']);
  assert.equal(cache.has('img-1'), false);
  assert.equal(cache.has('img-4'), true);
});

test('buildHardwareFfmpegArgs generates safe configs for RTX 3050+, AMD AMF, Intel QSV, and CPU libx264', () => {
  const nvencAuto = buildHardwareFfmpegArgs(HardwareEncoderType.NVENC, PerformanceMode.AUTO).join(' ');
  assert.ok(nvencAuto.includes('-c:v h264_nvenc'));
  assert.ok(nvencAuto.includes('-bufsize 12M'));
  assert.ok(nvencAuto.includes('-rc-lookahead 16'));

  const amf = buildHardwareFfmpegArgs(HardwareEncoderType.AMF, PerformanceMode.AUTO).join(' ');
  assert.ok(amf.includes('-c:v h264_amf'));

  const qsv = buildHardwareFfmpegArgs(HardwareEncoderType.QSV, PerformanceMode.AUTO).join(' ');
  assert.ok(qsv.includes('-c:v h264_qsv'));

  const cpu = buildHardwareFfmpegArgs(HardwareEncoderType.CPU_X264, PerformanceMode.AUTO).join(' ');
  assert.ok(cpu.includes('-c:v libx264'));
  assert.ok(cpu.includes('-preset veryfast'));
  assert.ok(cpu.includes('-threads 4'));

  const safeMode = getPerformanceGuardrailConfig(PerformanceMode.SAFE_LOW_VRAM);
  assert.equal(safeMode.maxCachedImages, 2);
  assert.equal(safeMode.thermalRestMs, 250);
});

test('formatChapterFolderName, formatPageFileName, and resolveProjectRelativeImagePath enforce per-chapter structure', () => {
  assert.equal(formatChapterFolderName(1), 'Chuong-1');
  assert.equal(formatChapterFolderName(12.5), 'Chuong-12.5');
  assert.equal(formatPageFileName(0, 'jpg'), 'trang_001.jpg');
  assert.equal(formatPageFileName(11, 'png'), 'trang_012.png');
  assert.equal(
    resolveProjectRelativeImagePath(2, 4, 'webp'),
    'images/Chuong-2/trang_005.webp'
  );
  assert.equal(detectImageExtension('https://cdn.site/p1.png?v=2'), 'png');
  assert.equal(detectImageExtension('image/webp'), 'webp');
  assert.equal(detectImageExtension('https://cdn.site/p1.jpg'), 'jpg');
  assert.equal(
    shouldFallbackToHeadlessBrowser('<div id="viewer"><canvas width="800" height="1200"></canvas></div>', 1),
    true
  );
});
