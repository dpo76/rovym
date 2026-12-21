// Simulated lifters for tests and the demo: a side-view body that squats or deadlifts,
// with faults that can be switched on. Lengths are fractions of the frame height.

import type { Lift, Point, PoseFrame, PoseTrack } from './types';

export interface SynthOptions {
  lift: Lift;
  reps?: number;
  fps?: number;
  /** +1 faces right, -1 faces left */
  facing?: 1 | -1;
  /** squat: thigh angle at the bottom, degrees below parallel (negative = above) per rep */
  depth?: (rep: number, reps: number) => number;
  /** extra forward chest tip (degrees) as the hips rise: squat out of the hole, deadlift off the floor */
  hipsFirst?: number;
  /** squat: extra forward lean (degrees) added per rep after the first */
  chestDropPerRep?: number;
  /** squat: heel rise at the bottom, fraction of frame height */
  heelLift?: number;
  /** squat: shoulders ahead (+) or behind (-) mid-foot at the bottom, fraction of frame height */
  balance?: number;
  /** deadlift: how far the bar swings out past mid-foot mid-pull, fraction of frame height */
  barDrift?: number;
  /** deadlift: hip angle short of straight at lockout (degrees) */
  softLockout?: number;
  /** deadlift: lean back past vertical at lockout (degrees) */
  leanBack?: number;
  /** how much slower the last rep's way up is (1 = same) */
  lastRepSlowdown?: number;
  /** pixel noise, fraction of frame */
  noise?: number;
  /** degrees of camera turn away from a pure side view (0 = side, 90 = front) */
  yaw?: number;
  width?: number;
  height?: number;
  seed?: number;
}

const SHIN = 0.2, THIGH = 0.21, TORSO = 0.27, ARM = 0.27, HEAD = 0.09;
const HEEL = -0.035, TOE = 0.1;

type V = { x: number; y: number };

export function synthTrack(o: SynthOptions): PoseTrack {
  const fps = o.fps ?? 30;
  const reps = o.reps ?? 5;
  const W = o.width ?? 720, H = o.height ?? 1280;
  const facing = o.facing ?? 1;
  const rnd = rng(o.seed ?? 7);
  const noise = o.noise ?? 0.0015;
  const yaw = ((o.yaw ?? 0) * Math.PI) / 180;
  const frames: PoseFrame[] = [];

  // Timeline: 1 s standing, then reps.
  const repLen = (r: number) => (o.lift === 'squat' ? 1.0 + 1.0 * slow(r) + 0.3 : 1.0 * slow(r) + 0.5 + 1.0 + 0.6);
  const slow = (r: number) => (r === reps - 1 ? o.lastRepSlowdown ?? 1 : 1);
  const total = 1 + Array.from({ length: reps }, (_, r) => repLen(r)).reduce((a, b) => a + b, 0) + 0.8;

  for (let i = 0; i <= total * fps; i++) {
    const t = i / fps;
    let tt = t - 1, r = 0;
    while (r < reps && tt > repLen(r)) { tt -= repLen(r); r++; }
    const pose = r >= reps || tt < 0 ? stand(o) : o.lift === 'squat' ? squatPose(o, r, reps, tt, slow(r)) : deadPose(o, r, reps, tt, slow(r));
    frames.push({ t, pts: toPoints(pose, facing, W, H, rnd, noise, yaw) });
  }
  return { frames, width: W, height: H };
}

interface Body { ank: V; heel: V; toe: V; knee: V; hip: V; sh: V; elb: V; wr: V; nose: V }

function chain(shin: number, beta: number, lean: number, heelLift = 0): Body {
  const d = Math.PI / 180;
  const ank = { x: 0, y: 0 };
  const knee = { x: SHIN * Math.sin(shin * d), y: SHIN * Math.cos(shin * d) };
  const hip = { x: knee.x - THIGH * Math.sin(beta * d), y: knee.y + THIGH * Math.cos(beta * d) };
  const sh = { x: hip.x + TORSO * Math.sin(lean * d), y: hip.y + TORSO * Math.cos(lean * d) };
  return {
    ank, knee, hip, sh,
    heel: { x: HEEL, y: heelLift }, toe: { x: TOE, y: 0 },
    elb: { x: sh.x - 0.05, y: sh.y - 0.1 }, wr: { x: sh.x + 0.01, y: sh.y - 0.02 },
    nose: { x: sh.x + 0.04 + HEAD * 0.3 * Math.sin(lean * d), y: sh.y + HEAD * 0.9 },
  };
}

function stand(o: SynthOptions): Body {
  // Deadlifts start and end with the bar on the floor.
  if (o.lift === 'deadlift') return deadPose(o, 0, 1, 99, 1);
  return chain(0, 0, 0);
}

/** Straight arms holding the bar over mid-foot (plus any drift). */
function hangArms(b: Body, drift: number) {
  const x = (HEEL + TOE) / 2 + drift;
  const dx = Math.max(-ARM * 0.9, Math.min(ARM * 0.9, x - b.sh.x));
  b.wr = { x: b.sh.x + dx, y: b.sh.y - Math.sqrt(ARM * ARM - dx * dx) };
  b.elb = { x: (b.sh.x + b.wr.x) / 2, y: (b.sh.y + b.wr.y) / 2 };
}

/** 0 → 1 → 0 over a rep: down, (pause), up. */
function squatPose(o: SynthOptions, r: number, reps: number, tt: number, slow: number): Body {
  const down = 1.0, up = 1.0 * slow;
  let f: number, rising = false, pu = 0;
  if (tt < down) f = ease(tt / down);
  else if (tt < down + up) { pu = (tt - down) / up; f = 1 - ease(pu); rising = true; }
  else f = 0;
  const depth = o.depth ? o.depth(r, reps) : 8;
  const beta = (90 + depth) * f;
  const shin = 32 * f;
  // Lean that puts the shoulders over mid-foot at the bottom, plus any requested offset.
  const base = chain(shin, beta, 0);
  const mid = (HEEL + TOE) / 2 + (o.balance ?? 0) * f;
  const s = Math.max(-1, Math.min(1, (mid - base.hip.x) / TORSO));
  let lean = (Math.asin(s) * 180) / Math.PI;
  lean += (o.chestDropPerRep ?? 0) * r * f;
  if (rising && o.hipsFirst) lean += o.hipsFirst * Math.sin(Math.PI * Math.min(1, pu / 0.7));
  return chain(shin, beta, lean, (o.heelLift ?? 0) * f);
}

/** Pull from the floor, hold, lower, pause. */
function deadPose(o: SynthOptions, _r: number, _reps: number, tt: number, slow: number): Body {
  const pull = 1.0 * slow, hold = 0.5, lower = 1.0;
  let u: number, pulling = false;
  if (tt < pull) { u = ease(tt / pull); pulling = true; }
  else if (tt < pull + hold) u = 1;
  else if (tt < pull + hold + lower) u = 1 - ease((tt - pull - hold) / lower);
  else u = 0;
  // Start: shins forward, hips above knees, chest over the bar. Lockout: standing tall.
  // A good pull keeps the back angle steady until the bar passes the knees: legs first, then hips.
  const shin0 = 16, beta0 = 70, lean0 = 65;
  const uK = Math.min(1, u * 1.5);
  const uT = ease(Math.max(0, (u - 0.3) / 0.7));
  let lean = lean0 * (1 - uT);
  if (pulling && o.hipsFirst) lean += o.hipsFirst * Math.sin(Math.PI * Math.min(1, u / 0.7));
  const softDeg = o.softLockout ?? 0;
  lean += softDeg * u;
  lean -= (o.leanBack ?? 0) * ease(Math.max(0, (u - 0.8) / 0.2));
  const shin = shin0 * (1 - uK);
  const beta = beta0 * (1 - uK) + softDeg * 0.3 * u;
  const b = chain(shin, beta, lean);
  const drift = (o.barDrift ?? 0) * Math.sin(Math.PI * u) * (pulling ? 1 : 0);
  // Arms hang straight down; at the floor the hands sit over mid-foot.
  hangArms(b, drift);
  return b;
}

function toPoints(b: Body, facing: number, W: number, H: number, rnd: () => number, noise: number, yaw: number): Point[] {
  const pts: Point[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.1 }));
  const ox = 0.5, oy = 0.9;
  const put = (i: number, p: V, depth: number, vis: number) => {
    // depth: + toward the camera (near side). Yaw turns the body so depth shows up as sideways spread.
    const x = p.x * Math.cos(yaw) + depth * Math.sin(yaw);
    pts[i] = {
      x: ox + (facing * x * H) / W + (rnd() - 0.5) * 2 * noise,
      y: oy - p.y + (rnd() - 0.5) * 2 * noise,
      v: vis,
    };
  };
  const half = 0.08; // half of hip/shoulder width
  const pairs: [number, number, V][] = [
    [11, 12, b.sh], [13, 14, b.elb], [15, 16, b.wr], [23, 24, b.hip], [25, 26, b.knee],
    [27, 28, b.ank], [29, 30, b.heel], [31, 32, b.toe],
  ];
  // Near side: left when facing right.
  const nearLeft = facing === 1;
  for (const [l, r, p] of pairs) {
    put(l, p, nearLeft ? half : -half, nearLeft ? 0.95 : 0.55);
    put(r, p, nearLeft ? -half : half, nearLeft ? 0.55 : 0.95);
  }
  put(0, b.nose, 0, 0.95);
  for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) put(i, { x: b.nose.x - 0.01, y: b.nose.y + 0.01 }, 0, 0.9);
  for (const [l, r] of [[17, 18], [19, 20], [21, 22]] as const) { put(l, b.wr, 0, 0.6); put(r, b.wr, 0, 0.6); }
  return pts;
}

function ease(x: number) { return (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2; }

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
