// Reads body points from a video, frame by frame, entirely in the browser.
// Uses Google's MediaPipe Pose Landmarker (Apache 2.0). The video never leaves the device.

import type { PoseFrame, PoseTrack } from './types';

/** Where the model file is served from. ROVYM hosts its own copy so no third party sees a request. */
export const MODEL_URL = '/models/pose_landmarker_full.task';
const WASM_BASE = '/mediapipe';
/** Frames per second to sample. Below about 8 the quickest reps start to go missing. */
const SAMPLE_FPS = 10;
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

/** Fetches a video on the network whole, once. Otherwise every jump could mean another request. */
export async function download(src: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(src, { signal }).catch((e) => { if ((e as Error).name === 'AbortError') throw e; return null; });
  const blob = res?.ok ? await res.blob() : null;
  if (!blob?.size) throw new FormVideoError('The video could not be downloaded. Try again, or choose it from your phone.');
  return URL.createObjectURL(blob);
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
    const fps = SAMPLE_FPS;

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
    if (/activeTexture|webgl/i.test(String((lastError as Error)?.message ?? lastError))) {
      throw new FormVideoError('This browser has graphics acceleration (WebGL) turned off, which body tracking needs. Turn it on, or try another browser.');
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

/**
 * Reads the video while it plays, up to five times normal speed, which is far quicker than jumping to every
 * frame. Speed is set so the tracking keeps up. Returns what it managed to read; gaps are filled in afterwards.
 */
async function playThrough(video: HTMLVideoElement, duration: number, fps: number, detect: (t: number) => PoseFrame, onProgress: (pct: number, label: string) => void, signal?: AbortSignal): Promise<PoseFrame[]> {
  if (!('requestVideoFrameCallback' in video) || !(await seek(video, 0, 5000))) return [];
  // The first couple of runs include one-off setup, so they don't count toward the speed test.
  const got: PoseFrame[] = [detect(video.currentTime)];
  detect(video.currentTime);
  const t0 = performance.now();
  detect(video.currentTime); detect(video.currentTime);
  let cost = (performance.now() - t0) / 2;
  // Lowered when the device can't decode or show frames that fast, seen as frames arriving too far apart.
  let limit = 5;
  const speed = () => Math.min(limit, 1000 / (cost * 1.35 + 8) / fps);
  if (speed() < 0.5) return got; // too slow to keep up: jumping frame to frame is steadier
  video.playbackRate = speed();
  return new Promise((resolve, reject) => {
    let done = false, idle = 0, handle = 0;
    const finish = (err?: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(idle);
      video.cancelVideoFrameCallback(handle);
      video.removeEventListener('ended', ended);
      video.pause();
      video.playbackRate = 1;
      if (err) reject(err); else resolve(got);
    };
    const ended = () => finish();
    // Playback that stalls (screen locked, low power mode) hands over to the slower way.
    const alive = () => { clearTimeout(idle); idle = window.setTimeout(() => finish(), 4000); };
    const next = () => { handle = video.requestVideoFrameCallback(onFrame); };
    const onFrame = (_: number, meta: { mediaTime: number }) => {
      if (done) return;
      if (signal?.aborted) return finish(new DOMException('Cancelled', 'AbortError'));
      alive();
      const last = got[got.length - 1].t;
      if (meta.mediaTime - last >= 1 / fps - 0.012) {
        try {
          const at = performance.now();
          got.push(detect(meta.mediaTime));
          cost = cost * 0.8 + (performance.now() - at) * 0.2;
          if (meta.mediaTime - last > 1.7 / fps) limit = Math.max(0.75, Math.min(limit, video.playbackRate) * 0.85);
          const want = speed();
          if (Math.abs(want - video.playbackRate) > 0.25) video.playbackRate = Math.max(0.5, want);
          if (got.length % 3 === 0) onProgress(meta.mediaTime / duration, `Finding your joints · ${Math.min(99, Math.round((meta.mediaTime / duration) * 100))}%`);
        } catch (e) { return finish(e); }
      }
      next();
    };
    video.addEventListener('ended', ended);
    alive();
    next();
    video.play().catch(() => finish());
  });
}

async function track(video: HTMLVideoElement, pose: Landmarker, duration: number, fps: number, onProgress: (pct: number, label: string) => void, signal: AbortSignal | undefined, pixels: boolean): Promise<PoseFrame[]> {
  // For the pixel path: frames scaled to at most 640 px wide (the model works at 256 px anyway).
  const scale = Math.min(1, 640 / video.videoWidth);
  const canvas = pixels ? document.createElement('canvas') : null;
  const g = canvas?.getContext('2d', { willReadFrequently: true }) ?? null;
  if (canvas) { canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale); }
  const detect = (t: number): PoseFrame => {
    let input: HTMLVideoElement | ImageData = video;
    if (canvas && g) { g.drawImage(video, 0, 0, canvas.width, canvas.height); input = g.getImageData(0, 0, canvas.width, canvas.height); }
    // Timestamps must keep increasing for as long as the same landmarker is used.
    const out = pose.detectForVideo(input, (lastStamp += Math.round(1000 / fps)));
    const lm = out.landmarks[0], wl = out.worldLandmarks?.[0];
    return {
      t,
      pts: lm ? lm.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })) : null,
      // The 3D estimate has no visibility of its own in some versions, so it borrows the 2D one.
      world: lm && wl ? wl.map((p, k) => ({ x: p.x, y: p.y, z: p.z, v: lm[k]?.visibility ?? 1 })) : null,
    };
  };

  const played = await playThrough(video, duration, fps, detect, onProgress, signal);

  // Anything playback skipped is read by jumping to it. When playback wasn't possible, that's every frame.
  const todo = missingTimes(played.map((f) => f.t), duration, fps);
  const extra: PoseFrame[] = [];
  let missed = 0;
  for (let i = 0; i < todo.length; i++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const t = todo[i];
    if (!(await seek(video, t, 5000))) {
      // A frame that never arrives is skipped, not waited on forever.
      extra.push({ t, pts: null });
      if (++missed >= 8 && missed > i / 4) {
        throw new FormVideoError("This phone couldn't step through the video frame by frame. Try a shorter clip, or record in 1080p instead of 4K.");
      }
      continue;
    }
    extra.push(detect(t));
    if (i % 3 === 0) {
      onProgress((i + 1) / todo.length, `Finding your joints · frame ${i + 1} of ${todo.length}`);
      // Let the screen update between frames.
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return [...played, ...extra].sort((a, b) => a.t - b.t);
}

/** Times still to read so that no gap is much longer than one sample. */
export function missingTimes(have: number[], duration: number, fps: number): number[] {
  const step = 1 / fps, out: number[] = [];
  let last = -step;
  for (const t of [...have, duration]) {
    if (t - last > step * 2.1) for (let x = last + step; x < t - step * 0.5; x += step) out.push(Math.min(x, duration - 0.001));
    last = t;
  }
  return out;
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
