import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateTslTimings,
  applyExplicitTimestampsToTsl,
  batchImagesForDeepAnalysis,
  buildCleanScriptText,
  buildTslDocument,
  computeSpotlightGridSlots,
  containsBannedWords,
  getCanvasDimensionsForAspectRatio,
  groupImagesForTslScenes,
  parseAndValidateTslJson,
  resolveActiveSubBeatAtTime,
  sanitizeCleanScriptSegment,
} from './tslPipeline';
import { MangaImage, SceneMood } from '../types/manga';

function makeImage(idx: number, chapterNumber = 1): MangaImage {
  return {
    id: `img-${chapterNumber}-${idx}`,
    chapterId: `ch-${chapterNumber}`,
    chapterNumber,
    chapterTitle: `Chương ${chapterNumber}`,
    pageIndex: idx - 1,
    src: `/p${idx}.jpg`,
    originalUrl: `/p${idx}.jpg`,
    width: 800,
    height: 1200,
    checked: true,
  };
}

test('sanitizeCleanScriptSegment & containsBannedWords block vcl/deo variants without harming normal Vietnamese', () => {
  assert.equal(containsBannedWords('Cảnh này đỉnh vcl luôn anh em ạ'), true);
  assert.equal(containsBannedWords('Trận chiến v.c.l quá thể'), true);
  assert.equal(containsBannedWords('Hắn đéo thèm quan tâm luôn'), true);
  assert.equal(containsBannedWords('Nó đ*o sợ ai cả'), true);
  assert.equal(containsBannedWords('Anh main đeo kính râm cực ngầu'), false);

  const sanitized = sanitizeCleanScriptSegment(
    '## [Cảnh 1]\nThanh niên này ngầu vcl luôn.\nNhưng hắn đéo thèm để ý (Chú thích: cảnh 2)'
  );
  assert.equal(containsBannedWords(sanitized), false);
  assert.equal(sanitized.includes('\n'), false);
  assert.equal(sanitized.includes('[Cảnh 1]'), false);
  assert.equal(sanitized.includes('##'), false);
  assert.ok(sanitized.endsWith('.'));
});

test('buildCleanScriptText produces one continuous block with no line breaks and preserves order', () => {
  const clean = buildCleanScriptText([
    { text_segment: 'Đoạn một mở đầu câu chuyện\nrất cuốn.' },
    { text_segment: 'Đoạn hai tiếp nối mạch truyện liền lạc.' },
    { noi_dung_cau: 'Đoạn ba bùng nổ cao trào cuối chương' },
  ]);
  assert.equal(clean.includes('\n'), false);
  assert.equal(clean.includes('\r'), false);
  assert.ok(clean.indexOf('Đoạn một') < clean.indexOf('Đoạn hai'));
  assert.ok(clean.indexOf('Đoạn hai') < clean.indexOf('Đoạn ba'));
  assert.ok(clean.endsWith('.'));
});

test('groupImagesForTslScenes & batchImagesForDeepAnalysis handle 4-5 scene groups and 8-10 image batches', () => {
  const imgs8 = Array.from({ length: 8 }, (_, i) => makeImage(i + 1, i < 4 ? 1 : 2));
  const groups8 = groupImagesForTslScenes(imgs8, 4);
  assert.deepEqual(
    groups8.map((g) => g.length),
    [4, 4]
  );
  assert.deepEqual(
    groups8.flat().map((i) => i.id),
    imgs8.map((i) => i.id)
  );

  const imgs9 = Array.from({ length: 9 }, (_, i) => makeImage(i + 1));
  const groups9 = groupImagesForTslScenes(imgs9, 5);
  assert.deepEqual(
    groups9.map((g) => g.length),
    [5, 4]
  );

  const imgs20 = Array.from({ length: 20 }, (_, i) => makeImage(i + 1));
  const batches9 = batchImagesForDeepAnalysis(imgs20, 9);
  assert.deepEqual(
    batches9.map((b) => b.length),
    [9, 9, 2]
  );
  const batches10 = batchImagesForDeepAnalysis(imgs20, 10);
  assert.deepEqual(
    batches10.map((b) => b.length),
    [10, 10]
  );
});

test('buildTslDocument, allocateTslTimings & parseAndValidateTslJson output exact v3 schema and support legacy v2', () => {
  const doc = buildTslDocument({
    projectName: 'Truyện Test',
    aspectRatio: '16:9',
    defaultFrameMode: 'spotlight_grid',
    storySummary: 'Tóm tắt đầu giữa cuối.',
    characters: [{ name: 'Tùng', role: 'Main', pronouns: 'cậu' }],
    segments: [
      {
        chapter_index: 1,
        text_segment: 'Mở đầu chúng ta thấy một cậu bé. Cậu bé đang ăn trái cây ngon lành.',
        image_ids: ['img-1', 'img-2', 'img-3', 'img-4'],
        sub_beats: [
          { image_id: 'img-1', cue_text: 'Mở đầu chúng ta thấy một cậu bé.', weight: 30 },
          { image_id: 'img-2', cue_text: 'Cậu bé đang ăn trái cây.', weight: 25 },
          { image_id: 'img-3', cue_text: 'Bỗng nhiên có tiếng động lạ.', weight: 25 },
          { image_id: 'img-4', cue_text: 'Cậu quay đầu nhìn lại.', weight: 20 },
        ],
        layout_mode: 'spotlight_grid',
        mood: SceneMood.CALM,
        weight: 60,
      },
      {
        chapter_index: 2,
        text_segment: 'Sang chương hai mọi thứ trở nên căng thẳng hơn bao giờ hết.',
        image_ids: ['img-5', 'img-6', 'img-7', 'img-8'],
        layout_mode: 'vertical_cascade',
        mood: SceneMood.TENSE,
        weight: 40,
      },
    ],
    externalVoiceDurationMs: 40000,
  });

  assert.equal(doc.version, '3.0');
  assert.equal(doc.background_color, '#FFFFFF');
  assert.equal(doc.external_voice_duration_sec, 40);
  assert.equal(doc.scenes[0].scene_id, 1);
  assert.equal(doc.scenes[0].chapter_index, 1);
  assert.equal(doc.scenes[0].layout_mode, 'spotlight_grid');
  assert.equal(doc.scenes[0].aspect_ratio, '16:9');
  assert.equal(doc.scenes[0].start_sec, 0);
  assert.equal(doc.scenes[0].end_ms, doc.scenes[1].start_ms);
  assert.equal(doc.scenes[1].end_sec, 40);
  assert.equal(doc.scenes[0].sub_beats[0].start_ms, 0);
  assert.equal(doc.scenes[0].sub_beats[3].end_ms, doc.scenes[0].end_ms);

  // Re-timing when another voice file (25,000 ms) is uploaded
  const retimed = allocateTslTimings(doc, 25000);
  assert.equal(retimed.scenes[0].duration_ms, 15000);
  assert.equal(retimed.scenes[1].duration_ms, 10000);
  assert.equal(retimed.scenes[1].end_sec, 25);

  // JSON round-trip validation
  const reparsed = parseAndValidateTslJson(JSON.stringify(retimed));
  assert.equal(reparsed.total_scenes, 2);
  assert.equal(reparsed.scenes[1].end_sec, 25);

  // Backwards compatibility with legacy v2 .tsl files
  const legacyV2 = JSON.stringify({
    project_name: 'Legacy Demo',
    ty_le_khung_hinh: 'landscape_wide',
    che_do_khung_hinh_mac_dinh: 'multi_panel_grid',
    external_voice_duration_ms: 20000,
    segments: [
      {
        chapter_number: 1,
        noi_dung_cau: 'Cảnh một hồi xưa.',
        danh_sach_image_id: ['img-1', 'img-2', 'img-3', 'img-4'],
        che_do_khung_hinh: 'stack_vertical',
        trong_so_thoi_gian: 50,
      },
      {
        chapter_number: 1,
        noi_dung_cau: 'Cảnh hai hồi xưa.',
        danh_sach_image_id: ['img-5', 'img-6', 'img-7', 'img-8'],
        che_do_khung_hinh: 'multi_panel_grid',
        trong_so_thoi_gian: 50,
      },
    ],
  });
  const upgraded = parseAndValidateTslJson(legacyV2);
  assert.equal(upgraded.aspect_ratio, '21:9');
  assert.equal(upgraded.scenes[0].layout_mode, 'vertical_cascade');
  assert.equal(upgraded.scenes[1].layout_mode, 'spotlight_grid');
  assert.equal(upgraded.scenes[1].end_sec, 20);
});

test('applyExplicitTimestampsToTsl applies Gemini audio timestamps monotonically across scenes and panels', () => {
  const base = buildTslDocument({
    projectName: 'Audio Sync Test',
    aspectRatio: '16:9',
    defaultFrameMode: 'spotlight_grid',
    storySummary: 'Test',
    characters: [],
    segments: [
      {
        chapter_index: 1,
        text_segment: 'Cảnh một nói chậm rãi.',
        image_ids: ['a1', 'a2', 'a3', 'a4'],
      },
      {
        chapter_index: 1,
        text_segment: 'Cảnh hai nói dồn dập hơn.',
        image_ids: ['b1', 'b2', 'b3', 'b4'],
      },
    ],
  });

  const aligned = applyExplicitTimestampsToTsl(
    base,
    [
      {
        scene_id: 1,
        start_sec: 0,
        end_sec: 8.5,
        panel_timings: [
          { image_id: 'a1', start_sec: 0, end_sec: 2.0 },
          { image_id: 'a2', start_sec: 2.0, end_sec: 4.5 },
          { image_id: 'a3', start_sec: 4.5, end_sec: 6.5 },
          { image_id: 'a4', start_sec: 6.5, end_sec: 8.5 },
        ],
      },
      {
        scene_id: 2,
        start_sec: 8.5,
        end_sec: 15.0,
      },
    ],
    15000
  );

  assert.equal(aligned.external_voice_duration_sec, 15);
  assert.equal(aligned.scenes[0].start_sec, 0);
  assert.equal(aligned.scenes[0].end_sec, 8.5);
  assert.equal(aligned.scenes[0].sub_beats[1].end_sec, 4.5);
  assert.equal(aligned.scenes[1].start_sec, 8.5);
  assert.equal(aligned.scenes[1].end_sec, 15);
});

test('resolveActiveSubBeatAtTime advances panels strictly in narration order ("nói đến đâu ảnh đến đó")', () => {
  const beats = [
    { image_id: 'img-1', cue_text: 'Cậu bé xuất hiện.', weight: 1, start_ms: 0, end_ms: 2500, start_sec: 0, end_sec: 2.5 },
    { image_id: 'img-2', cue_text: 'Cậu bé ăn trái cây.', weight: 1, start_ms: 2500, end_ms: 5000, start_sec: 2.5, end_sec: 5 },
    { image_id: 'img-3', cue_text: 'Quái vật lao tới.', weight: 1, start_ms: 5000, end_ms: 7500, start_sec: 5, end_sec: 7.5 },
    { image_id: 'img-4', cue_text: 'Cậu tung chiêu phản đòn.', weight: 1, start_ms: 7500, end_ms: 10000, start_sec: 7.5, end_sec: 10 },
  ];

  assert.equal(resolveActiveSubBeatAtTime(beats, [], 0, 10000, 1000).activeImageId, 'img-1');
  assert.equal(resolveActiveSubBeatAtTime(beats, [], 0, 10000, 3000).activeImageId, 'img-2');
  assert.equal(resolveActiveSubBeatAtTime(beats, [], 0, 10000, 6000).activeImageId, 'img-3');
  assert.equal(resolveActiveSubBeatAtTime(beats, [], 0, 10000, 9000).activeImageId, 'img-4');
});

test('computeSpotlightGridSlots and canvas dimensions fit cleanly for 16:9, 4:3, and 21:9', () => {
  const dims169 = getCanvasDimensionsForAspectRatio('16:9');
  const dims43 = getCanvasDimensionsForAspectRatio('4:3');
  const dims219 = getCanvasDimensionsForAspectRatio('21:9');
  assert.deepEqual([dims169.width, dims169.height], [1920, 1080]);
  assert.deepEqual([dims43.width, dims43.height], [1440, 1080]);
  assert.deepEqual([dims219.width, dims219.height], [2560, 1080]);

  for (const ratio of ['16:9', '4:3', '21:9'] as const) {
    const dims = getCanvasDimensionsForAspectRatio(ratio);
    for (const count of [4, 5]) {
      const slots = computeSpotlightGridSlots(count, dims.width, dims.height);
      assert.equal(slots.length, count);
      for (const s of slots) {
        assert.ok(s.x >= 0 && s.y >= 0);
        assert.ok(s.x + s.width <= dims.width);
        assert.ok(s.y + s.height <= dims.height);
        assert.ok(s.width > 100 && s.height > 100);
      }
      if (ratio === '21:9') {
        assert.equal(slots[0].y, slots[slots.length - 1].y);
      }
    }
  }
});
