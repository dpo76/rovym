// Copies MediaPipe's WebAssembly files into public/ so ROVYM serves them itself (no third-party requests).
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const src = join(dirname(require.resolve('@mediapipe/tasks-vision')), 'wasm');
const out = 'public/mediapipe';
mkdirSync(out, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm']) {
  copyFileSync(join(src, f), join(out, f));
}
console.log('MediaPipe files copied to', out);
