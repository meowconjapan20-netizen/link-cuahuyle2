/**
 * Windows 11 Multi-GPU FFmpeg Hardware Runner
 * Supports:
 * - NVIDIA RTX 3050+ (h264_nvenc)
 * - AMD Radeon (h264_amf)
 * - Intel Arc / Iris Xe (h264_qsv)
 * - CPU Software Fallback (libx264)
 *
 * Enforces sliding-window RAM buffer & thermal rest pauses (150-250ms) per performance mode.
 * Usage: node desktop/ffmpeg-nvenc-runner.mjs ./recap-manifest.json ./output-recap-1080p.mp4
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import ffmpegStatic from 'ffmpeg-static';

const execFileAsync = promisify(execFile);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getEmbeddedFfmpegPath() {
  if (!ffmpegStatic) return null;
  const unpacked = ffmpegStatic.replace('app.asar', 'app.asar.unpacked');
  if (fs.existsSync(unpacked)) return unpacked;
  if (fs.existsSync(ffmpegStatic)) return ffmpegStatic;
  return null;
}

async function detectEncoder() {
  const embedded = getEmbeddedFfmpegPath();
  const candidates = embedded ? [embedded, 'ffmpeg'] : ['ffmpeg'];
  let fallbackBinary = embedded || 'ffmpeg';

  for (const bin of candidates) {
    try {
      const { stdout } = await execFileAsync(bin, ['-hide_banner', '-encoders'], {
        timeout: 3000,
      });
      if (bin === embedded) fallbackBinary = bin;
      if (stdout.includes('h264_nvenc')) return { encoder: 'h264_nvenc', ffmpegPath: bin };
      if (stdout.includes('h264_amf')) return { encoder: 'h264_amf', ffmpegPath: bin };
      if (stdout.includes('h264_qsv')) return { encoder: 'h264_qsv', ffmpegPath: bin };
    } catch {
      // ignore binary missing or timeout
    }
  }
  return { encoder: 'libx264', ffmpegPath: fallbackBinary };
}

function getCodecArgs(encoder, mode) {
  if (encoder === 'h264_nvenc') {
    if (mode === 'safe_low_vram') {
      return ['-c:v', 'h264_nvenc', '-preset', 'p3', '-cq', '24', '-maxrate', '6M', '-bufsize', '8M', '-rc-lookahead', '8'];
    }
    if (mode === 'max_boost') {
      return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-cq', '21', '-maxrate', '12M', '-bufsize', '16M', '-rc-lookahead', '24'];
    }
    return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '23', '-maxrate', '8M', '-bufsize', '12M', '-rc-lookahead', '16'];
  }
  if (encoder === 'h264_amf') {
    return ['-c:v', 'h264_amf', '-quality', mode === 'max_boost' ? 'quality' : 'balanced', '-rc', 'cqp', '-qp_i', '23', '-qp_p', '23', '-maxrate', '8M', '-bufsize', '12M'];
  }
  if (encoder === 'h264_qsv') {
    return ['-c:v', 'h264_qsv', '-preset', mode === 'max_boost' ? 'slower' : 'medium', '-global_quality', '23', '-maxrate', '8M', '-bufsize', '12M'];
  }
  return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-threads', '4'];
}

function runFfmpeg(ffmpegPath, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { stdio: 'inherit' });
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg thoát với mã lỗi ${code}`));
    });
    proc.on('error', reject);
  });
}

async function main() {
  const manifestPath = process.argv[2] || 'recap-manifest.json';
  const outputPath = process.argv[3] || 'manga-recap-1080p.mp4';

  if (!fs.existsSync(manifestPath)) {
    console.error(`Không tìm thấy file kịch bản manifest: ${manifestPath}`);
    process.exit(1);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const mode = manifest.performanceMode || 'auto';
  const thermalRestMs = manifest.thermalRestMs || (mode === 'safe_low_vram' ? 250 : 200);
  const { encoder, ffmpegPath } = await detectEncoder();
  const codecArgs = getCodecArgs(encoder, mode);

  console.log(`[Multi-GPU Runner] Bộ mã hóa: ${encoder} | FFmpeg: ${ffmpegPath} | Chế độ: ${mode}`);

  const tempDir = path.resolve('.tmp-render-chunks');
  fs.mkdirSync(tempDir, { recursive: true });
  const segmentFiles = [];

  for (let i = 0; i < manifest.scenes.length; i++) {
    const scene = manifest.scenes[i];
    const segOut = path.join(tempDir, `seg_${String(i).padStart(4, '0')}.mp4`);
    const durationSec = (scene.durationMs / 1000).toFixed(3);
    const totalFrames = Math.max(30, Math.round((scene.durationMs / 1000) * 30));

    const isTall = scene.motionPreset === 'vertical_pan_zoom';
    const vfFilter = isTall
      ? `scale=1920:-2,crop=1920:1080:0:'(ih-1080)*t/${durationSec}',format=yuv420p`
      : `scale=2200:-2,zoompan=z='min(zoom+0.0012,1.14)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1920x1080:fps=30,format=yuv420p`;

    const args = ['-y', '-loop', '1', '-t', durationSec, '-i', scene.imagePath];
    if (scene.audioPath && fs.existsSync(scene.audioPath)) {
      args.push('-i', scene.audioPath, '-shortest');
    } else {
      args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000', '-shortest');
    }

    args.push(
      '-vf', vfFilter,
      ...codecArgs,
      '-r', '30',
      '-c:a', 'aac',
      '-b:a', '192k',
      segOut
    );

    console.log(`[${encoder}] Đang render cảnh ${i + 1}/${manifest.scenes.length} (${durationSec}s)...`);
    await runFfmpeg(ffmpegPath, args);
    segmentFiles.push(segOut);

    await sleep(thermalRestMs);
  }

  const concatListPath = path.join(tempDir, 'concat.txt');
  fs.writeFileSync(
    concatListPath,
    segmentFiles.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'),
    'utf-8'
  );

  await runFfmpeg(ffmpegPath, [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', concatListPath,
    '-c', 'copy',
    outputPath,
  ]);

  fs.rmSync(tempDir, { recursive: true, force: true });
  console.log(`Hoàn tất xuất video Full HD 1080p 30fps tại: ${outputPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
