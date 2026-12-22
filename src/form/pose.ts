// Reads body points from a video, frame by frame, entirely in the browser.
// Uses Google's MediaPipe Pose Landmarker (Apache 2.0). The video never leaves the device.

import type { PoseFrame, PoseTrack } from './types';

/** Where the model file is served from. ROVYM hosts its own copy so no third party sees a request. */
export const MODEL_URL = '/models/pose_landmarker_full.task';
const WASM_BASE = '/mediapipe';
/** Frames per second to sample: enough for lifting tempo, fast enough on a phone. */
const SAMPLE_FPS = 15;
export const MAX_SECONDS = 90;

export class FormVideoError extends Error {}

type Landmarker = {
  detectForVideo(v: HTMLVideoElement | ImageData, ms: number): { landmarks: { x: number; y: number; z: number; visibility?: number }[][] };
  close(): void;
};

const cached: Partial<Record<'GPU' | 'CPU', Promise<Landmarker>>> = {};

async function landmarker(delegate: 'GPU' | 'CPU'): Promise<Landmarker> {
  if (!cached[delegate]) {
    const p = (async () => {
      const head = await fetch(MODEL_URL, { method: 'HEAD' }).catch(() => null);
      if (!head?.ok) throw new FormVideoError("Form check isn't switched on yet. The body-tracking model hasn't been added to ROVYM.");
      const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
      const files = await FilesetResolver.forVisionTasks(WASM_BASE);
      return (await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      })) as unknown as Landmarker;
    })();
    cached[delegate] = p;
    p.catch(() => { delete cached[delegate]; });
  }
  return cached[delegate]!;
}

/** Start loading the model early (e.g. when the form screen opens). */
export function warmUp() {
  landmarker('GPU').catch(() => undefined);
}

export async function readPoses(
  src: string,
  onProgress: (pct: number, label: string) => void,
  signal?: AbortSignal,
): Promise<{ track: PoseTrack; video: HTMLVideoElement }> {
  onProgress(0, 'Getting ready');
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = src;
  await once(video, 'loadeddata', 'The video could not be opened. Try an MP4 or MOV file.');
  const duration = video.duration;
  if (!Number.isFinite(duration) || duration <= 0) throw new FormVideoError('The video could not be read.');
  if (duration > MAX_SECONDS) throw new FormVideoError(`Trim the video to one set, under ${MAX_SECONDS} seconds.`);
  if (!video.videoWidth || !video.videoHeight) throw new FormVideoError('The video has no picture.');

  // Graphics-accelerated tracking first. If this device can't run it (no WebGL), start again on the main
  // processor, handing the model plain pixels copied from each frame.
  let lastError: unknown;
  for (const [delegate, pixels] of [['GPU', false], ['CPU', true]] as const) {
    let pose: Landmarker;
    try { pose = await landmarker(delegate); } catch (e) { if (e instanceof FormVideoError) throw e; lastError = e; continue; }
    try {
      const frames = await track(video, pose, duration, onProgress, signal, pixels);
      onProgress(1, 'Checking your form');
      return { track: { frames, width: video.videoWidth, height: video.videoHeight }, video };
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      lastError = e;
      try { pose.close(); } catch { /* already gone */ }
      delete cached[delegate];
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function track(video: HTMLVideoElement, pose: Landmarker, duration: number, onProgress: (pct: number, label: string) => void, signal: AbortSignal | undefined, pixels: boolean): Promise<PoseFrame[]> {
  const frames: PoseFrame[] = [];
  // For the pixel path: frames scaled to at most 640 px wide (the model works at 256 px anyway).
  const scale = Math.min(1, 640 / video.videoWidth);
  const canvas = pixels ? document.createElement('canvas') : null;
  const g = canvas?.getContext('2d', { willReadFrequently: true }) ?? null;
  if (canvas) { canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale); }
  const step = 1 / SAMPLE_FPS;
  const total = Math.floor(duration / step) + 1;
  // Timestamps must keep increasing across runs of the same landmarker.
  const base = (lastStamp += 1000);
  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const t = Math.min(i * step, duration - 0.001);
    await seek(video, t);
    let input: HTMLVideoElement | ImageData = video;
    if (canvas && g) { g.drawImage(video, 0, 0, canvas.width, canvas.height); input = g.getImageData(0, 0, canvas.width, canvas.height); }
    const out = pose.detectForVideo(input, base + Math.round(t * 1000) + i);
    lastStamp = Math.max(lastStamp, base + Math.round(t * 1000) + i);
    const lm = out.landmarks[0];
    frames.push({ t, pts: lm ? lm.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })) : null });
    if (i % 3 === 0) onProgress((i + 1) / total, 'Finding your joints');
  }
  return frames;
}

let lastStamp = 0;

function seek(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(v.currentTime - t) < 1e-4 && v.readyState >= 2) return resolve();
    const done = () => { v.removeEventListener('seeked', done); resolve(); };
    v.addEventListener('seeked', done);
    v.currentTime = t;
  });
}

function once(v: HTMLVideoElement, ev: string, failMsg: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = () => { cleanup(); resolve(); };
    const bad = () => { cleanup(); reject(new FormVideoError(failMsg)); };
    const cleanup = () => { v.removeEventListener(ev, ok); v.removeEventListener('error', bad); };
    v.addEventListener(ev, ok);
    v.addEventListener('error', bad);
  });
}
