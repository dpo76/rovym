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

type Mark = { x: number; y: number; z: number; visibility?: number };

type Landmarker = {
  detectForVideo(v: HTMLVideoElement | ImageData, ms: number): { landmarks: Mark[][]; worldLandmarks?: Mark[][] };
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
  let stage = 'opening the video';
  onProgress(0, 'Opening your video');
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';
  // Phones (iPhone especially) decode more reliably when the player is on the page, so it sits there, invisible.
  video.className = 'pose-reader';
  document.body.appendChild(video);
  try {
    video.src = src;
    video.load();
    await waitFor(video, 'loadedmetadata', 20000, 'The video could not be opened. Try an MP4 or MOV file.');
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw new FormVideoError('The video could not be read.');
    if (duration > MAX_SECONDS) throw new FormVideoError(`Trim the video to one set, under ${MAX_SECONDS} seconds.`);
    if (!video.videoWidth || !video.videoHeight) throw new FormVideoError('The video has no picture.');
    if (video.readyState < 2) {
      // Some phones won't decode a frame until the video has played. Nudge it, muted.
      await video.play().catch(() => undefined);
      video.pause();
      await waitFor(video, 'loadeddata', 15000, 'This phone could not decode the video. Try recording in 1080p instead of 4K.');
    }

    stage = 'loading the form coach';
    onProgress(0, 'Loading the form coach (first time only)');
    // Long videos are sampled a little less often so a check never takes more than a few minutes.
    const fps = Math.min(SAMPLE_FPS, Math.max(10, MAX_FRAMES / duration));

    // Graphics-accelerated tracking first. If this device can't run it (no WebGL), start again on the main
    // processor, handing the model plain pixels copied from each frame.
    let lastError: unknown;
    for (const [delegate, pixels] of [['GPU', false], ['CPU', true]] as const) {
      let pose: Landmarker;
      stage = 'loading the form coach';
      try { pose = await landmarker(delegate); } catch (e) { if (e instanceof FormVideoError) throw e; lastError = e; continue; }
      try {
        stage = 'reading frames';
        const frames = await track(video, pose, duration, fps, onProgress, signal, pixels);
        onProgress(1, 'Checking your form');
        return { track: { frames, width: video.videoWidth, height: video.videoHeight }, video };
      } catch (e) {
        if ((e as Error).name === 'AbortError' || e instanceof FormVideoError) throw e;
        lastError = e;
        try { pose.close(); } catch { /* already gone */ }
        delete cached[delegate];
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  } catch (e) {
    if ((e as Error).name === 'AbortError' || e instanceof FormVideoError) throw e;
    throw new Error(`While ${stage}: ${(e as Error)?.message ?? e}`);
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
}

const MAX_FRAMES = 450;

async function track(video: HTMLVideoElement, pose: Landmarker, duration: number, fps: number, onProgress: (pct: number, label: string) => void, signal: AbortSignal | undefined, pixels: boolean): Promise<PoseFrame[]> {
  const frames: PoseFrame[] = [];
  // For the pixel path: frames scaled to at most 640 px wide (the model works at 256 px anyway).
  const scale = Math.min(1, 640 / video.videoWidth);
  const canvas = pixels ? document.createElement('canvas') : null;
  const g = canvas?.getContext('2d', { willReadFrequently: true }) ?? null;
  if (canvas) { canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale); }
  const step = 1 / fps;
  const total = Math.floor(duration / step) + 1;
  // Timestamps must keep increasing across runs of the same landmarker.
  const base = (lastStamp += 1000);
  let missed = 0;
  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const t = Math.min(i * step, duration - 0.001);
    if (!(await seek(video, t, 5000))) {
      // A frame that never arrives is skipped, not waited on forever.
      frames.push({ t, pts: null });
      if (++missed >= 8 && missed > i / 4) {
        throw new FormVideoError("This phone couldn't step through the video frame by frame. Try a shorter clip, or record in 1080p instead of 4K.");
      }
      continue;
    }
    let input: HTMLVideoElement | ImageData = video;
    if (canvas && g) { g.drawImage(video, 0, 0, canvas.width, canvas.height); input = g.getImageData(0, 0, canvas.width, canvas.height); }
    const stamp = base + Math.round(t * 1000) + i;
    const out = pose.detectForVideo(input, stamp);
    lastStamp = Math.max(lastStamp, stamp);
    const lm = out.landmarks[0];
    const wl = out.worldLandmarks?.[0];
    frames.push({
      t,
      pts: lm ? lm.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })) : null,
      // The 3D estimate has no visibility of its own in some versions, so it borrows the 2D one.
      world: lm && wl ? wl.map((p, k) => ({ x: p.x, y: p.y, z: p.z, v: lm[k]?.visibility ?? 1 })) : null,
    });
    if (i % 3 === 0) {
      onProgress((i + 1) / total, `Finding your joints · frame ${i + 1} of ${total}`);
      // Let the screen update between frames.
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return frames;
}

let lastStamp = 0;

/** Moves the video to a time. Resolves false if the frame doesn't arrive in time. */
function seek(v: HTMLVideoElement, t: number, timeout: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (Math.abs(v.currentTime - t) < 1e-4 && v.readyState >= 2) return resolve(true);
    let timer = 0;
    const done = (ok: boolean) => { v.removeEventListener('seeked', onSeeked); clearTimeout(timer); resolve(ok); };
    const onSeeked = () => done(true);
    v.addEventListener('seeked', onSeeked);
    timer = window.setTimeout(() => done(v.readyState >= 2 && Math.abs(v.currentTime - t) < 0.05), timeout);
    v.currentTime = t;
  });
}

function waitFor(v: HTMLVideoElement, ev: 'loadedmetadata' | 'loadeddata', timeout: number, failMsg: string): Promise<void> {
  const ready = ev === 'loadedmetadata' ? 1 : 2;
  if (v.readyState >= ready) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer = 0;
    const cleanup = () => { v.removeEventListener(ev, ok); v.removeEventListener('error', bad); clearTimeout(timer); };
    const ok = () => { cleanup(); resolve(); };
    const bad = () => { cleanup(); reject(new FormVideoError(failMsg)); };
    v.addEventListener(ev, ok);
    v.addEventListener('error', bad);
    timer = window.setTimeout(() => { cleanup(); if (v.readyState >= ready) resolve(); else reject(new FormVideoError(failMsg)); }, timeout);
  });
}
