import { spawn } from 'node:child_process';
import { resolveEmbeddedFfmpegPath } from './hardwareDetector.ts';

/**
 * Compresses & scales down any manga panel to max width 768px (maintaining aspect ratio)
 * as JPEG (~78% quality, FFmpeg `-q:v 5`) in memory via pipe before base64 encoding.
 * Keeps each panel around ~250 tokens so 4-5 panels + Rolling Memory never exceeds 8192 tokens.
 */
export async function optimizeImageBufferForOllamaVision(
  inputBuffer: Buffer,
  options?: {
    maxWidth?: number;
    qscale?: number;
    ffmpegBin?: string;
    timeoutMs?: number;
  }
): Promise<{
  buffer: Buffer;
  mimeType: string;
  resized: boolean;
}> {
  const maxWidth = options?.maxWidth ?? 768;
  const qscale = options?.qscale ?? 5; // MJPEG q:v 5 ~ 78% JPEG quality
  const timeoutMs = options?.timeoutMs ?? 8000;
  const ffmpegBin =
    options?.ffmpegBin || resolveEmbeddedFfmpegPath() || 'ffmpeg';

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    'pipe:0',
    '-frames:v',
    '1',
    '-vf',
    `scale='min(${maxWidth},iw)':-2`,
    '-q:v',
    String(qscale),
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    'pipe:1',
  ];

  return new Promise((resolve) => {
    let settled = false;
    const finishFallback = () => {
      if (settled) return;
      settled = true;
      resolve({
        buffer: inputBuffer,
        mimeType: 'image/jpeg',
        resized: false,
      });
    };

    try {
      const proc = spawn(ffmpegBin, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

      const outChunks: Buffer[] = [];
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        finishFallback();
      }, timeoutMs);

      proc.stdout.on('data', (chunk: Buffer) => {
        outChunks.push(chunk);
      });

      proc.on('error', () => {
        clearTimeout(timer);
        finishFallback();
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        if (settled) return;
        const out = Buffer.concat(outChunks);
        // Validate JPEG SOI marker (0xFF 0xD8)
        if (code === 0 && out.length > 100 && out[0] === 0xff && out[1] === 0xd8) {
          settled = true;
          resolve({
            buffer: out,
            mimeType: 'image/jpeg',
            resized: true,
          });
        } else {
          finishFallback();
        }
      });

      proc.stdin.on('error', () => {});
      proc.stdin.end(inputBuffer);
    } catch {
      finishFallback();
    }
  });
}
