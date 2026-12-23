// A simulated 3D lifter for every movement pattern: two poses (rest and turning point) and a camera angle.
import { P, type PoseTrack, type Point3 } from '../src/form/types';

export interface Pose { tilt: number; hip: number; knee: number; sh: number; el: number; hipB?: number; kneeB?: number; spread?: number; heel?: number; shrug?: number }
export interface Move { a: Pose; b: Pose; /** arms move out to the sides instead of in front */ wide?: boolean; /** arms sweep level with the floor: sh = degrees out from straight ahead */ level?: boolean; /** what stays still */ fixed?: 'feet' | 'hips' | 'hands'; yaw?: number }
export interface Opts { reps?: number; down?: number; up?: number; noise?: number; /** change the turning point for a given rep */ at?: (rep: number, b: Pose) => Pose; hide?: number[] }

const TORSO = 0.5, THIGH = 0.42, SHIN = 0.42, UP = 0.29, FORE = 0.26, SHW = 0.18, HIPW = 0.12;
const D = Math.PI / 180;
type V = [number, number, number]; // forward, up, left
const dir = (deg: number): V => [Math.sin(deg * D), Math.cos(deg * D), 0];
const plus = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

function body(p: Pose, wide: boolean, level = false): V[] {
  const out: V[] = Array.from({ length: 33 }, () => [0, 0, 0] as V);
  const top = plus([0, p.shrug ?? 0, 0], dir(p.tilt), TORSO);
  out[P.nose] = plus(top, dir(p.tilt), 0.2);
  for (const s of [1, -1] as const) {
    const L = s === 1;
    const [ish, iel, iwr, ihip, ikn, ian, ihe, ito] = L ? [11, 13, 15, 23, 25, 27, 29, 31] : [12, 14, 16, 24, 26, 28, 30, 32];
    out[ihip] = [0, 0, s * HIPW];
    const sh = plus(top, [0, 0, s * SHW]);
    out[ish] = sh;
    const armAt = (phi: number): V => {
      if (level) return [Math.cos(phi * D), -0.1, s * Math.sin(phi * D)];
      if (!wide) return dir(p.tilt + 180 - phi);
      const down = dir(p.tilt + 180);
      return [down[0] * Math.cos(phi * D), down[1] * Math.cos(phi * D), s * Math.sin(phi * D)];
    };
    out[iel] = plus(sh, armAt(p.sh), UP);
    out[iwr] = plus(out[iel], armAt(p.sh + (level ? -1 : 1) * (180 - p.el)), FORE);
    const hip = L ? p.hip : p.hipB ?? p.hip, knee = L ? p.knee : p.kneeB ?? p.knee;
    const thigh = dir(p.tilt + hip), w = (p.spread ?? 0) * D;
    out[ikn] = plus(out[ihip], [thigh[0] * Math.cos(w), thigh[1] * Math.cos(w), s * Math.sin(w)], THIGH);
    out[ian] = plus(out[ikn], dir(p.tilt + hip + 180 - knee), SHIN);
    out[ihe] = plus(out[ian], [-0.05, -0.05, 0]);
    out[ito] = plus(out[ian], [0.15, -0.06 - (p.heel ?? 0), 0]);
  }
  return out;
}

export function moveTrack(m: Move, o: Opts = {}): PoseTrack {
  const fps = 12, reps = o.reps ?? 6, out = o.down ?? 1, back = o.up ?? 1, hold = 0.4, W = 720, H = 1280;
  const len = out + back + hold;
  const frames: PoseTrack['frames'] = [];
  const yaw = (m.yaw ?? 0) * D;
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const ease = (x: number) => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2;
  const anchorOf = (b: V[]) => (m.fixed === 'hips' ? [0, 0, 0] as V : m.fixed === 'hands' ? b[P.lWrist] : plus(b[P.lAnkle], [0, -((m.a.heel ?? 0) as number), 0]));
  const rest = body(m.a, !!m.wide, m.level), at0 = anchorOf(rest);
  for (let i = 0; i <= (1 + reps * len + 0.6) * fps; i++) {
    const t = i / fps, r = Math.floor((t - 1) / len), tt = t - 1 - r * len;
    const f = t < 1 || r >= reps ? 0 : tt < out ? ease(tt / out) : 1 - ease((tt - out) / back);
    const b = o.at ? o.at(Math.max(0, Math.min(reps - 1, r)), m.b) : m.b;
    const p = Object.fromEntries((Object.keys({ ...m.a, ...b }) as (keyof Pose)[]).map((k) => {
      const from = m.a[k] ?? (k === 'hipB' ? m.a.hip : k === 'kneeB' ? m.a.knee : 0), to = b[k] ?? (k === 'hipB' ? b.hip : k === 'kneeB' ? b.knee : 0);
      return [k, from + (to - from) * f];
    })) as unknown as Pose;
    const pts = body(p, !!m.wide, m.level), at = anchorOf(pts);
    const lift = p.heel ?? 0;
    // Camera: 0 = side (facing right), 90 = front, -90 = back.
    const cam = pts.map((q): Point3 => {
      const v: V = [q[0] - at[0] + at0[0], q[1] - at[1] + at0[1] + lift, q[2]];
      const n = o.noise ?? 0.004;
      return { x: v[0] * Math.cos(yaw) + v[2] * Math.sin(yaw) + rnd() * n, y: -v[1] + rnd() * n, z: -v[0] * Math.sin(yaw) + v[2] * Math.cos(yaw) * -1 + rnd() * n, v: 0.95 };
    });
    for (const h of o.hide ?? []) cam[h].v = 0.1;
    const hips = { x: (cam[23].x + cam[24].x) / 2, y: (cam[23].y + cam[24].y) / 2, z: (cam[23].z + cam[24].z) / 2 };
    frames.push({ t, pts: cam.map((c) => ({ x: 0.5 + (c.x * 330) / W, y: 0.5 + (c.y * 330) / H, v: c.v })), world: cam.map((c) => ({ x: c.x - hips.x, y: c.y - hips.y, z: c.z - hips.z, v: c.v })) });
  }
  return { frames, width: W, height: H };
}

const stand: Pose = { tilt: 0, hip: 178, knee: 176, sh: 5, el: 172 };
const sit: Pose = { tilt: -8, hip: 98, knee: 92, sh: 5, el: 172 };
const p = (base: Pose, o: Partial<Pose>): Pose => ({ ...base, ...o });

/** One good-form example of every pattern the engine checks. */
export const MOVES = {
  hinge: { a: stand, b: p(stand, { tilt: 78, hip: 88, knee: 160, sh: 78 }), yaw: 0 },
  lunge: { a: p(stand, { hip: 165, hipB: 195, knee: 165, kneeB: 165 }), b: p(stand, { tilt: 5, hip: 88, knee: 90, hipB: 188, kneeB: 95 }), fixed: 'feet', yaw: 0 },
  'leg-press': { a: { tilt: -45, hip: 110, knee: 165, sh: 10, el: 150 }, b: { tilt: -45, hip: 65, knee: 85, sh: 10, el: 150 }, fixed: 'hips', yaw: 0 },
  'leg-extension': { a: sit, b: p(sit, { knee: 170 }), fixed: 'hips', yaw: 0 },
  'leg-curl': { a: p(sit, { knee: 170 }), b: p(sit, { knee: 80 }), fixed: 'hips', yaw: 0 },
  'hip-thrust': { a: { tilt: -50, hip: 105, knee: 85, sh: 30, el: 150 }, b: { tilt: -88, hip: 176, knee: 92, sh: 30, el: 150 }, yaw: 0 },
  'hip-extension': { a: { tilt: 130, hip: 95, knee: 175, sh: 60, el: 50 }, b: { tilt: 50, hip: 175, knee: 175, sh: 60, el: 50 }, fixed: 'hips', yaw: 0 },
  'hip-spread': { a: p(sit, { spread: 5 }), b: p(sit, { spread: 35 }), fixed: 'hips', yaw: 90 },
  'calf-raise': { a: stand, b: p(stand, { heel: 0.09 }), yaw: 0 },
  'overhead-press': { a: p(sit, { sh: 168, el: 170 }), b: p(sit, { sh: 75, el: 78 }), wide: true, fixed: 'hips', yaw: 90 },
  bench: { a: { tilt: -90, hip: 150, knee: 90, sh: 90, el: 172 }, b: { tilt: -90, hip: 150, knee: 90, sh: 15, el: 82 }, fixed: 'hips', yaw: 0 },
  'chest-press': { a: p(sit, { sh: 80, el: 168 }), b: p(sit, { sh: -5, el: 80 }), fixed: 'hips', yaw: 0 },
  'push-up': { a: { tilt: 68, hip: 178, knee: 178, sh: 78, el: 172 }, b: { tilt: 84, hip: 178, knee: 178, sh: 5, el: 82 }, fixed: 'hands', yaw: 0 },
  dip: { a: p(stand, { tilt: 12, knee: 100, sh: 5, el: 172 }), b: p(stand, { tilt: 18, knee: 100, sh: -50, el: 85 }), fixed: 'hands', yaw: 0 },
  fly: { a: p(sit, { sh: 25, el: 155 }), b: p(sit, { sh: 85, el: 155 }), level: true, fixed: 'hips', yaw: 90 },
  'rear-fly': { a: p(sit, { sh: 25, el: 155 }), b: p(sit, { sh: 85, el: 155 }), level: true, fixed: 'hips', yaw: -90 },
  'side-raise': { a: stand, b: p(stand, { sh: 88, el: 165 }), wide: true, yaw: 90 },
  'front-raise': { a: stand, b: p(stand, { sh: 90, el: 170 }), yaw: 0 },
  pulldown: { a: p(sit, { sh: 160, el: 172 }), b: p(sit, { sh: 45, el: 70 }), wide: true, fixed: 'hips', yaw: -90 },
  'pull-up': { a: p(stand, { sh: 165, el: 172 }), b: p(stand, { sh: 40, el: 60 }), wide: true, fixed: 'hands', yaw: -90 },
  row: { a: p(sit, { tilt: 2, sh: 75, el: 168 }), b: p(sit, { tilt: -6, sh: -20, el: 75 }), fixed: 'hips', yaw: 0 },
  'face-pull': { a: p(stand, { sh: 95, el: 168 }), b: p(stand, { sh: 60, el: 60 }), yaw: 0 },
  'upright-row': { a: stand, b: p(stand, { sh: 80, el: 55 }), yaw: 0 },
  'straight-arm-pulldown': { a: p(stand, { tilt: 15, sh: 120, el: 160 }), b: p(stand, { tilt: 15, sh: 20, el: 160 }), yaw: 0 },
  shrug: { a: stand, b: p(stand, { shrug: 0.07 }), yaw: 90 },
  curl: { a: stand, b: p(stand, { sh: 14, el: 42 }), yaw: 0 },
  pushdown: { a: p(stand, { sh: 8, el: 75 }), b: p(stand, { sh: 5, el: 170 }), yaw: 0 },
  'overhead-extension': { a: p(stand, { sh: 170, el: 172 }), b: p(stand, { sh: 165, el: 65 }), yaw: 0 },
  crunch: { a: { tilt: -88, hip: 140, knee: 80, sh: 60, el: 40 }, b: { tilt: -45, hip: 97, knee: 80, sh: 60, el: 40 }, fixed: 'hips', yaw: 0 },
  'leg-raise': { a: p(stand, { sh: 175 }), b: p(stand, { sh: 175, hip: 88 }), fixed: 'hips', yaw: 0 },
} satisfies Record<string, Move>;
