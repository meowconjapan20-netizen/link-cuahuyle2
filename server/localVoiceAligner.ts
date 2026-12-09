import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ffmpegStaticPath from 'ffmpeg-static';
import { TslDocument } from '../src/types/manga.ts';
import {
  applyExplicitTimestampsToTsl,
  roundToSec,
} from '../src/utils/tslPipeline.ts';

const execFileAsync = promisify(execFile);

export interface SilenceInterval {
  startSec: number;
  endSec: number;
}

/**
 * Parses FFmpeg `silencedetect` stderr lines into structured silence intervals.
 */
export function parseFfmpegSilenceOutput(stderr: string): number[] {
  const pauseMidpoints: number[] = [];
  let pendingStart: number | null = null;

  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
    if (startMatch) {
      pendingStart = Number.parseFloat(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/silence_end:\s*([0-9.]+)/);
    if (endMatch) {
      const endSec = Number.parseFloat(endMatch[1]);
      if (Number.isFinite(endSec)) {
        const midpoint =
          pendingStart !== null && Number.isFinite(pendingStart)
            ? (pendingStart + endSec) / 2
            : endSec;
        pauseMidpoints.push(roundToSec(midpoint * 1000));
      }
      pendingStart = null;
    }
  }

  return pauseMidpoints.filter((t, i, arr) => t > 0.25 && (i === 0 || t > arr[i - 1] + 0.15));
}

/**
 * Snaps proportional scene weights to the closest natural speech pause detected
 * by FFmpeg in the user's uploaded voice track (100% offline, zero API quota).
 */
export function mapPausePointsToTslScenes(
  doc: TslDocument,
  pauseMidpointsSec: number[],
  durationMs: number
): TslDocument {
  if (doc.scenes.length <= 1) {
    return applyExplicitTimestampsToTsl(
      doc,
      [
        {
          scene_id: doc.scenes[0]?.scene_id ?? 1,
          start_sec: 0,
          end_sec: roundToSec(durationMs),
        },
      ],
      durationMs
    );
  }

  const totalWeight = doc.scenes.reduce((a, s) => a + Math.max(1, s.weight || 1), 0);
  const totalSec = Math.max(1, durationMs / 1000);
  const boundaries: number[] = [0];
  let cumWeight = 0;

  for (let i = 0; i < doc.scenes.length - 1; i++) {
    cumWeight += Math.max(1, doc.scenes[i].weight || 1);
    const idealSec = (cumWeight / totalWeight) * totalSec;
    const prevBound = boundaries[boundaries.length - 1];
    const minNext = prevBound + 0.6;
    const maxNext = totalSec - 0.6 * (doc.scenes.length - 1 - i);

    let bestSec = idealSec;
    if (pauseMidpointsSec.length > 0) {
      const tolerance = Math.max(1.2, (totalSec / doc.scenes.length) * 0.45);
      let bestDist = Infinity;
      for (const p of pauseMidpointsSec) {
        if (p < minNext || p > maxNext) continue;
        const dist = Math.abs(p - idealSec);
        if (dist <= tolerance && dist < bestDist) {
          bestDist = dist;
          bestSec = p;
        }
      }
    }

    boundaries.push(roundToSec(Math.max(minNext, Math.min(maxNext, bestSec)) * 1000));
  }
  boundaries.push(roundToSec(durationMs));

  const alignments = doc.scenes.map((sc, idx) => ({
    scene_id: sc.scene_id,
    start_sec: boundaries[idx],
    end_sec: boundaries[idx + 1],
  }));

  return applyExplicitTimestampsToTsl(doc, alignments, durationMs);
}

/**
 * Analyzes an external voice track offline using FFmpeg silencedetect to detect
 * real spoken phrases and pause boundaries without needing cloud AI APIs.
 */
export async function alignExternalVoiceLocally(params: {
  audioBase64: string;
  mimeType: string;
  durationMs: number;
  tslDocument: TslDocument;
  tempRootDir?: string;
}): Promise<{ tslDocument: TslDocument; detectedPauses: number }> {
  const { audioBase64, mimeType, durationMs, tslDocument, tempRootDir } = params;
  const ffmpegBin =
    (ffmpegStaticPath && fs.existsSync(ffmpegStaticPath) ? ffmpegStaticPath : null) ||
    'ffmpeg';

  const ext = mimeType.includes('wav')
    ? '.wav'
    : mimeType.includes('ogg')
      ? '.ogg'
      : mimeType.includes('m4a') || mimeType.includes('mp4')
        ? '.m4a'
        : '.mp3';

  const baseTmp = tempRootDir || os.tmpdir();
  fs.mkdirSync(baseTmp, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(baseTmp, 'voice-sync-'));
  const audioFile = path.join(tmpDir, `voice${ext}`);

  let pauses: number[] = [];
  try {
    const cleanB64 = audioBase64.includes(',')
      ? audioBase64.split(',').pop() || ''
      : audioBase64;
    fs.writeFileSync(audioFile, Buffer.from(cleanB64, 'base64'));

    const { stderr } = await execFileAsync(
      ffmpegBin,
      ['-i', audioFile, '-af', 'silencedetect=noise=-32dB:d=0.25', '-f', 'null', '-'],
      { timeout: 30000 }
    );
    pauses = parseFfmpegSilenceOutput(stderr);
  } catch {
    pauses = [];
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return {
    tslDocument: mapPausePointsToTslScenes(tslDocument, pauses, durationMs),
    detectedPauses: pauses.length,
  };
}
