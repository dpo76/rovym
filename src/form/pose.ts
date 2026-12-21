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
  detectForVideo(v: HTMLVideoElement, ms: number): { landmarks: { x: number; y: number; z: number; visibility?: number }[][] };
  close(): void;
};

let cached: Promise<Landmarker> | null = null;

async function landmarker(): Promise<Landmarker> {
  if (!cached) {
    cached = (async () => {
      const head = await fetch(MODEL_URL, { method: 'HEAD' }).catch(() => null);
      if (!head?.ok) throw new FormVideoError("Form check isn't switched on yet. The body-tracking model hasn't been added to ROVYM.");
      const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
      const files = await FilesetResolver.forVisionTasks(WASM_BASE);
      const make = (delegate: 'GPU' | 'CPU') => PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      // Some phones can't run the GPU path; fall back to the CPU.
      return (await make('GPU').catch(() => make('CPU'))) as unknown as Landmarker;
    })();
    cached.catch(() => { cached = null; });
  }
  return cached;
}

/** Start loading the model early (e.g. when the form screen opens). */
export function warmUp() {
  landmarker().catch(() => undefined);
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

  const pose = await landmarker();
  const frames: PoseFrame[] = [];
  const step = 1 / SAMPLE_FPS;
  const total = Math.floor(duration / step) + 1;
  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const t = Math.min(i * step, duration - 0.001);
    await seek(video, t);
    const out = pose.detectForVideo(video, Math.round(t * 1000) + i); // timestamps must keep increasing
    const lm = out.landmarks[0];
    frames.push({ t, pts: lm ? lm.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })) : null });
    if (i % 3 === 0) onProgress((i + 1) / total, 'Finding your joints');
  }
  onProgress(1, 'Checking your form');
  return { track: { frames, width: video.videoWidth, height: video.videoHeight }, video };
}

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
