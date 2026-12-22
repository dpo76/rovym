// Copies MediaPipe's WebAssembly files into public/ so ROVYM serves them itself (no third-party requests).
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const src = join(dirname(require.resolve('@mediapipe/tasks-vision')), 'wasm');
const out = 'public/mediapipe';
mkdirSync(out, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm']) {
  copyFileSync(join(src, f), join(out, f));
}

// The pose model, checked against its known hash so a corrupted or swapped file never ships.
const MODEL = 'assets/models/pose_landmarker_full.task';
const MODEL_SHA256 = '4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad';
const hash = createHash('sha256').update(readFileSync(MODEL)).digest('hex');
if (hash !== MODEL_SHA256) throw new Error(`Pose model hash mismatch: ${hash}`);
mkdirSync('public/models', { recursive: true });
copyFileSync(MODEL, 'public/models/pose_landmarker_full.task');
mkdirSync('public/samples', { recursive: true });
for (const f of ['deadlift-usmc.mp4', 'backsquat-usmc.mp4']) copyFileSync(`assets/samples/${f}`, `public/samples/${f}`);
console.log('MediaPipe files, verified pose model and sample videos copied into public/');
