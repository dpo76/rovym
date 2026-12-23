// Form check for everything beyond the squat and deadlift. One engine measures every movement the same way:
// joint angles over time → reps → a short list of checks per movement pattern (SPECS). Angles come from two
// estimates, the flat picture and the model's 3D guess. A fault is only called when neither estimate clears it.

import { PATTERN_NAME, type PatternId } from './catalog';
import { P, type FormCard, type FormResult, type Point, type Point3, type PoseTrack, type RepMetrics, type View } from './types';

type P3 = { x: number; y: number; z: number };
type Joint = 'elbow' | 'shoulder' | 'hip' | 'knee' | 'body';
type SignalId = 'elbow' | 'shoulder' | 'hip' | 'knee' | 'lean' | 'spread' | 'open' | 'rise' | 'shrug';

const RAD = 180 / Math.PI;
const VIS = 0.35;

/** Everything measured on every frame. Angles in degrees; NaN where it couldn't be seen. */
export interface Measures {
  t: number[];
  n: number;
  view: View;
  /** torso length in pixels */
  torso: number;
  /** 3D angle, averaged over the sides that can be seen */
  a3: Record<Joint, number[]>;
  /** flat-picture angle, same sides */
  a2: Record<Joint, number[]>;
  /** each side's 3D knee angle */
  knees: [number[], number[]];
  /** torso tilt from upright toward the front (+) or back (-) of the body, degrees */
  lean: number[];
  /** angle between the thighs */
  spread: number[];
  /** angle between the upper arms: how far they are spread */
  open: number[];
  /** hands above the shoulders, in torso lengths (- = below) */
  hands: number[];
  handSide: [number[], number[]];
  /** heights in the picture, in torso lengths, up = + */
  shoulderY: number[];
  hipY: number[];
  handY: number[];
  /** shoulders above hips, in torso lengths */
  shrug: number[];
  /** upper arm direction: share pointing out to the side rather than forward (0–1) */
  sideways: number[];
  /** distance between the ankles in torso lengths, in 3D */
  stance: number[];
  /** share of the video each joint could be seen */
  seen: Record<Joint, number>;
  side: 'left' | 'right';
}

const TRIPLES: Record<Joint, [number, number, number][]> = {
  elbow: [[P.lShoulder, P.lElbow, P.lWrist], [P.rShoulder, P.rElbow, P.rWrist]],
  shoulder: [[P.lHip, P.lShoulder, P.lElbow], [P.rHip, P.rShoulder, P.rElbow]],
  hip: [[P.lShoulder, P.lHip, P.lKnee], [P.rShoulder, P.rHip, P.rKnee]],
  knee: [[P.lHip, P.lKnee, P.lAnkle], [P.rHip, P.rKnee, P.rAnkle]],
  body: [[P.lShoulder, P.lHip, P.lAnkle], [P.rShoulder, P.rHip, P.rAnkle]],
};

export function measure(track: PoseTrack): Measures {
  const { frames, width: W, height: H } = track;
  const t = frames.map((f) => f.t);
  const px = (p: Point): P3 => ({ x: p.x * W, y: p.y * H, z: 0 });
  const ok = (p: Point | Point3 | undefined, min = VIS) => !!p && p.v >= min;
  const torso = pct(frames.map((f) => {
    const q = f.pts;
    return q ? len(sub(mid(px(q[P.lShoulder]), px(q[P.rShoulder])), mid(px(q[P.lHip]), px(q[P.rHip])))) : NaN;
  }), 80);

  const per = (f: (pts: Point[], world: P3[]) => number) => clean(frames.map((fr) => (fr.pts ? f(fr.pts, fr.world ?? fr.pts.map(px)) : NaN)));
  const joint = (j: Joint, flat: boolean, only?: 0 | 1) => per((pts, world) => {
    let sum = 0, w = 0;
    TRIPLES[j].forEach((ids, s) => {
      if (only !== undefined && s !== only) return;
      const v = Math.min(...ids.map((i) => pts[i]?.v ?? 0));
      if (v < VIS) return;
      const [a, b, c] = ids.map((i) => (flat ? px(pts[i]) : world[i]));
      const g = angle(a, b, c);
      if (Number.isFinite(g)) { sum += g * v * v; w += v * v; }
    });
    return w ? sum / w : NaN;
  });
  const joints = Object.keys(TRIPLES) as Joint[];
  const a3 = Object.fromEntries(joints.map((j) => [j, joint(j, false)])) as Record<Joint, number[]>;
  const a2 = Object.fromEntries(joints.map((j) => [j, joint(j, true)])) as Record<Joint, number[]>;

  const height = (l: number, r: number) => per((q) => {
    const v = [q[l], q[r]].filter((p) => ok(p));
    return v.length ? -(v.reduce((s, p) => s + p.y * H, 0) / v.length) / torso : NaN;
  });
  const shoulderY = height(P.lShoulder, P.rShoulder), hipY = height(P.lHip, P.rHip), handY = height(P.lWrist, P.rWrist);
  const handSide = ([[P.lWrist, P.lShoulder], [P.rWrist, P.rShoulder]] as const).map(([w, s]) =>
    per((q) => (ok(q[w]) && ok(q[s]) ? ((q[s].y - q[w].y) * H) / torso : NaN))) as [number[], number[]];
  const hands = t.map((_, k) => mean([handSide[0][k], handSide[1][k]]));

  const lean = per((q, w) => {
    if (![P.lShoulder, P.rShoulder, P.lHip, P.rHip].every((i) => ok(q[i]))) return NaN;
    const up = sub(mid(w[P.lShoulder], w[P.rShoulder]), mid(w[P.lHip], w[P.rHip]));
    // Which way the chest points: at right angles to the shoulder line, level with the floor.
    const across = add(sub(w[P.lShoulder], w[P.rShoulder]), sub(w[P.lHip], w[P.rHip]));
    const fwd = unit({ x: -across.z, y: 0, z: across.x }); // y points down
    const ahead = -(up.x * fwd.x + up.z * fwd.z);
    return Math.atan2(ahead, -up.y) * RAD;
  });
  const sideways = per((_, w) => {
    const across = unit(sub(w[P.lShoulder], w[P.rShoulder]));
    const out = ([[P.lShoulder, P.lElbow, 1], [P.rShoulder, P.rElbow, -1]] as const).map(([s, e, d]) => {
      const u = unit(sub(w[e], w[s]));
      return d * dot(u, across);
    });
    return mean(out);
  });
  const worldTorso = median(frames.map((f) => (f.world ? len(sub(mid(f.world[P.lShoulder], f.world[P.rShoulder]), mid(f.world[P.lHip], f.world[P.rHip]))) : NaN))) || torso;
  const spread = per((q, w) => ([P.lHip, P.rHip, P.lKnee, P.rKnee].every((i) => ok(q[i]))
    ? angle(add(w[P.lKnee], sub(mid(w[P.lHip], w[P.rHip]), w[P.lHip])), mid(w[P.lHip], w[P.rHip]), add(w[P.rKnee], sub(mid(w[P.lHip], w[P.rHip]), w[P.rHip]))) : NaN));
  const open = per((q, w) => ([P.lShoulder, P.rShoulder, P.lElbow, P.rElbow].every((i) => ok(q[i]))
    ? angle(sub(w[P.lElbow], w[P.lShoulder]), { x: 0, y: 0, z: 0 }, sub(w[P.rElbow], w[P.rShoulder])) : NaN));
  const stance = per((q, w) => (ok(q[P.lAnkle]) && ok(q[P.rAnkle]) ? len(sub(w[P.lAnkle], w[P.rAnkle])) / worldTorso : NaN));

  // Camera direction, from the 3D line across the shoulders.
  const yaw = median(frames.map((f) => (f.world ? Math.atan2(Math.abs(f.world[P.lShoulder].z - f.world[P.rShoulder].z), Math.abs(f.world[P.lShoulder].x - f.world[P.rShoulder].x)) * RAD : NaN)));
  const facing = median(frames.map((f) => (f.pts ? f.pts[P.lShoulder].x - f.pts[P.rShoulder].x : NaN))) > 0;
  const view: View = yaw >= 60 ? 'side' : yaw > 25 ? 'three-quarter' : facing ? 'front' : 'back';

  const seen = Object.fromEntries(joints.map((j) => [j, a3[j].filter(Number.isFinite).length / Math.max(1, t.length)])) as Record<Joint, number>;
  const vis = (ids: number[]) => frames.reduce((s, f) => s + (f.pts ? ids.reduce((a, i) => a + f.pts![i].v, 0) : 0), 0);
  const side = vis([P.lShoulder, P.lElbow, P.lWrist, P.lHip, P.lKnee]) >= vis([P.rShoulder, P.rElbow, P.rWrist, P.rHip, P.rKnee]) ? 'left' : 'right';
  return {
    t, n: t.length, view, torso, a3, a2, knees: [joint('knee', false, 0), joint('knee', false, 1)], lean, spread, open, hands, handSide,
    shoulderY, hipY, handY, shrug: t.map((_, k) => shoulderY[k] - hipY[k]), sideways, stance, seen, side,
  };
}

/** The middle 76% of a smooth move takes about 55% of its time; the ends are too slow to time exactly. */
const EASED = 0.55;

/** Smallest change that counts as a rep, per signal (degrees, or torso lengths). */
const MIN_SWING: Record<SignalId, number> = { elbow: 30, shoulder: 25, hip: 25, knee: 25, lean: 12, spread: 15, open: 35, rise: 0.09, shrug: 0.06 };

export function signal(m: Measures, id: SignalId): number[] {
  if (id === 'lean') return m.lean;
  if (id === 'spread') return m.spread;
  if (id === 'open') return m.open;
  if (id === 'rise') return m.hipY;
  if (id === 'shrug') return m.shrug;
  return m.a3[id];
}

export interface Rep { s: number; k: number; e: number }

/**
 * Finds reps: from rest, to the turning point, and back. `dir` is +1 when the signal goes up toward the
 * turning point. Setting up, racking and one-off moves are dropped because they don't match the other reps.
 */
export function findReps(y: number[], t: number[], dir: 1 | -1, minSwing: number): Rep[] {
  const g = y.map((v) => v * dir);
  // The usual range ignores a wild moment at either end; the wide one catches a short set in a long video.
  const usual = repsWithin(g, t, minSwing, 10), wide = repsWithin(g, t, minSwing, 3);
  const work = (r: Rep[]) => r.length * (median(r.map((q) => g[q.k] - Math.max(g[q.s], g[q.e]))) || 0);
  return work(wide) > work(usual) * 1.15 ? wide : usual;
}

function repsWithin(g: number[], t: number[], minSwing: number, tail: number): Rep[] {
  const lo = pct(g, tail), hi = pct(g, 100 - tail);
  if (!(hi - lo >= minSwing)) return [];
  const delta = Math.max(minSwing * 0.6, (hi - lo) * 0.45);
  // Turning points: a high or low only counts once the signal has moved away from it by delta.
  const ext: { k: number; high: boolean }[] = [];
  let hiK = -1, loK = -1, trend = 0;
  for (let k = 0; k < g.length; k++) {
    const v = g[k];
    if (!Number.isFinite(v)) continue;
    if (hiK < 0 || v > g[hiK]) hiK = k;
    if (loK < 0 || v < g[loK]) loK = k;
    if (trend >= 0 && g[hiK] - v >= delta) { ext.push({ k: hiK, high: true }); trend = -1; loK = k; hiK = k; }
    else if (trend <= 0 && v - g[loK] >= delta) { ext.push({ k: loK, high: false }); trend = 1; hiK = k; loK = k; }
  }
  if (trend) ext.push(trend > 0 ? { k: hiK, high: true } : { k: loK, high: false });
  const reps: Rep[] = [];
  for (let i = 0; i + 2 < ext.length; i++) {
    if (ext[i].high) continue;
    const a = ext[i].k, k = ext[i + 1].k, b = ext[i + 2].k;
    // A pause at rest isn't part of the rep: start at the last moment still near rest, end at the first moment back.
    const near = (r: number) => g[r] + 0.12 * (g[k] - g[r]);
    let s = a, e = b;
    for (let j = a; j < k; j++) if (g[j] <= near(a)) s = j;
    for (let j = b; j > k; j--) if (g[j] <= near(b)) e = j;
    reps.push({ s, k, e });
  }
  if (reps.length < 3) return reps.filter((r) => t[r.e] - t[r.s] >= 0.5);
  const size = median(reps.map((r) => g[r.k] - Math.max(g[r.s], g[r.e])));
  const time = median(reps.map((r) => t[r.e] - t[r.s]));
  const base = median(reps.map((r) => g[r.s]));
  return reps.filter((r) => {
    const d = g[r.k] - Math.max(g[r.s], g[r.e]), l = t[r.e] - t[r.s];
    return l >= 0.5 && d <= size * 1.7 && d >= size * 0.4 && l <= time * 2.5 && l >= time * 0.35 && Math.abs(g[r.s] - base) < size * 0.8;
  });
}

/**
 * Drops first and last "reps" that are really getting into position or putting the weight back: the body or
 * hands are somewhere they never are during the rest of the set.
 */
export function trimEdges(m: Measures, reps: Rep[]): Rep[] {
  if (reps.length < 4) return reps;
  const tests: [number[], number][] = [[m.lean, 14], [m.shoulderY, 0.3], [m.hands, 0.55], [m.hipY, 0.4]];
  // The start of the first rep and the end of the last one often blend into sitting down or standing up. That's fine.
  const odd = (r: Rep, rest: Rep[], when: ('s' | 'k' | 'e')[]) => tests.some(([y, tol]) => when.some((w) => {
    const usual = rest.map((q) => y[q[w]]);
    return Math.abs(y[r[w]] - median(usual)) > Math.max(tol, 2.5 * (pct(usual, 90) - pct(usual, 10)));
  }));
  let out = reps;
  for (const edge of [0, -1]) for (let i = 0; i < 2 && out.length >= 4; i++) {
    const r = out.at(edge)!, rest = out.filter((q) => q !== r);
    const size = (q: Rep) => { const v = m.lean.slice(q.s, q.e + 1); return pct(v, 95) - pct(v, 5); };
    if (!odd(r, rest, edge ? ['s', 'k'] : ['k', 'e']) && !(size(r) > median(rest.map(size)) * 1.4 + 5)) break;
    out = rest;
  }
  return out;
}

// ---------- the checks each movement gets ----------

type When = 'rest' | 'turn';
interface EndCheck {
  id: string; area: string; when: When; joint: Joint;
  /** the joint must open to at least this, or close to at most this */
  atLeast?: number; atMost?: number;
  bad: [string, string]; cue: string; good: [string, string]; keep: string;
}
interface SteadyCheck { id: string; area: string; joint: Joint; limit: number; bad: [string, string]; what: string; cue: string; good: [string, string]; keep: string }
interface Spec {
  /** first signal that can be seen well enough is used to count reps */
  signals: [SignalId, 1 | -1][];
  /** the hard part of the rep is on the way to the turning point (curl), or on the way back (press) */
  effort: 'out' | 'back';
  ends?: EndCheck[];
  steady?: SteadyCheck[];
  /** how far the torso may rock during a rep, degrees */
  swing?: [number, string];
  /** lowering faster than this many seconds gets a cue; 0 = don't judge */
  lower?: number;
  /** compare left and right hands from the front or back */
  even?: boolean;
  hands?: { atMost: number; bad: [string, string]; cue: string; good: [string, string]; keep: string };
  tip: string;
}

const fullStretch = (cue: string, what = 'Your arms'): EndCheck => ({
  id: 'stretch', area: 'FULL STRETCH', when: 'rest', joint: 'elbow', atLeast: 140, bad: [`${what} don’t straighten`, 'between reps'], cue,
  good: [`${what} straighten`, 'between reps.'], keep: 'That full stretch is worth keeping, especially when the last reps get hard.',
});
const lockout = (cue: string): EndCheck => ({
  id: 'lockout', area: 'TOP OF THE REP', when: 'rest', joint: 'elbow', atLeast: 138, bad: ['You stop short', 'of full reach'], cue,
  good: ['You finish', 'each rep fully.'], keep: 'Same reach on every rep makes your progress easy to compare week to week.',
});
const bendDeep = (area: string, cue: string, atMost = 112): EndCheck => ({
  id: 'depth', area, when: 'turn', joint: 'elbow', atMost, bad: ['The range is cut short', 'at the bottom'], cue,
  good: ['You lower', 'through a full range.'], keep: 'Keep that depth as the weight goes up. If it shrinks, the weight is too heavy.',
});
const SWING_PULL = 'Brace your trunk and let your back and arms move the weight. If you have to rock to start it, drop the weight a step.';
const SWING_STAND = 'Stand tall, brace, and keep your torso still. If you need a swing to start the rep, go lighter.';
const KNEE_DEEP = (cue: string): EndCheck => ({
  id: 'depth', area: 'DEPTH', when: 'turn', joint: 'knee', atMost: 108, bad: ['Depth came up short', ''], cue,
  good: ['Your knees bend', 'through a full range.'], keep: 'Keep this depth as the weight climbs.',
});

export const SPECS: Record<Exclude<PatternId, 'squat' | 'deadlift'>, Spec> = {
  hinge: {
    signals: [['hip', -1], ['lean', 1]], effort: 'back', lower: 1,
    ends: [
      { id: 'hinge', area: 'HINGE', when: 'turn', joint: 'hip', atMost: 115, bad: ['The hinge is shallow', ''], cue: 'Push your hips straight back until you feel your hamstrings stretch, then stop.', good: ['You hinge', 'deep at the hips.'], keep: 'Hips back, not down. That’s the whole lift.' },
      { id: 'lockout', area: 'LOCKOUT', when: 'rest', joint: 'hip', atLeast: 155, bad: ['You don’t stand', 'all the way up'], cue: 'Finish each rep tall: squeeze your glutes until your hips are straight.', good: ['You stand', 'all the way up.'], keep: 'Finish every rep like this.' },
    ],
    steady: [{ id: 'knees', area: 'KNEES', joint: 'knee', limit: 45, bad: ['Your knees bend', 'too much'], what: 'your knees bent', cue: 'Set a slight knee bend at the top and hold it. If the knees keep bending, it turns into a squat.', good: ['Your knees stay', 'softly bent.'], keep: 'That keeps the load on your hamstrings and glutes.' }],
    tip: 'Film from the side with your whole body in frame.',
  },
  lunge: {
    signals: [['knee', -1], ['hip', -1]], effort: 'back', lower: 0.8, ends: [KNEE_DEEP('Drop your back knee straight down until it’s just above the floor. Shorten the set before you shorten the reps.')],
    swing: [30, 'Keep your chest over your hips. A slight forward lean is fine, as long as it stays the same.'],
    tip: 'Film from the side with both feet in frame.',
  },
  'leg-press': {
    signals: [['knee', -1], ['hip', -1]], effort: 'back', lower: 1, ends: [KNEE_DEEP('Lower until your knees reach about 90°, as long as your lower back stays on the pad. Use less weight if you need to.')],
    tip: 'Film from the side with your hips, knees and feet in frame.',
  },
  'leg-extension': {
    signals: [['knee', 1]], effort: 'out', lower: 1,
    ends: [{ id: 'top', area: 'TOP OF THE REP', when: 'turn', joint: 'knee', atLeast: 148, bad: ['Your legs don’t', 'straighten at the top'], cue: 'Lift until your knees are straight and hold for one count. Go lighter if you can’t.', good: ['Your legs straighten', 'at the top.'], keep: 'That top squeeze is the hardest part. Keep it.' }],
    tip: 'Film from the side with your hips, knees and feet in frame.',
  },
  'leg-curl': {
    signals: [['knee', -1]], effort: 'out', lower: 1,
    ends: [{ id: 'top', area: 'SQUEEZE', when: 'turn', joint: 'knee', atMost: 105, bad: ['The curl stops', 'too early'], cue: 'Curl until your heels come close to your glutes, or as far as the pad allows.', good: ['You curl', 'all the way in.'], keep: 'Full curls on every rep. Keep it.' }],
    steady: [{ id: 'hips', area: 'HIPS', joint: 'hip', limit: 30, bad: ['Your hips move', 'with the weight'], what: 'your hip angle changed', cue: 'Press your hips into the pad and move only your lower legs.', good: ['Your hips stay', 'planted.'], keep: 'Only the lower legs move. That’s what you want.' }],
    tip: 'Film from the side with your hips, knees and feet in frame.',
  },
  'hip-thrust': {
    signals: [['hip', 1], ['rise', 1]], effort: 'out', lower: 0.8,
    ends: [{ id: 'lockout', area: 'LOCKOUT', when: 'turn', joint: 'hip', atLeast: 152, bad: ['Your hips stop', 'short of level'], cue: 'Drive through your heels until your body is flat from shoulders to knees, then pause for one count.', good: ['Your hips reach', 'full lockout.'], keep: 'Pause there for a count to get more from the same weight.' }],
    tip: 'Film from the side with your shoulders, hips and feet in frame.',
  },
  'hip-extension': {
    signals: [['hip', 1], ['lean', -1]], effort: 'out', lower: 0.8,
    ends: [{ id: 'lockout', area: 'TOP OF THE REP', when: 'turn', joint: 'hip', atLeast: 150, bad: ['You stop before', 'your hips are straight'], cue: 'Squeeze your glutes until your body makes a straight line, and stop there.', good: ['Your hips straighten', 'on each rep.'], keep: 'A straight line is the finish. There’s no need to arch past it.' }],
    tip: 'Film from the side with your whole body in frame.',
  },
  'hip-spread': { signals: [['spread', 1]], effort: 'out', lower: 1, swing: [20, 'Sit back against the pad and keep your torso still.'], tip: 'Film from the front with both knees in frame.' },
  'calf-raise': { signals: [['rise', 1]], effort: 'out', lower: 0.8, tip: 'Film from the side, close enough that your whole body fills the frame.' },
  'overhead-press': {
    signals: [['elbow', -1], ['shoulder', -1]], effort: 'back', lower: 0.8, even: true,
    ends: [bendDeep('BOTTOM', 'Lower until your hands reach about chin height, then press.'), lockout('Press until your arms are nearly straight overhead. Drop the weight a little if you can’t reach it.')],
    swing: [22, 'Squeeze your glutes and keep your ribs down so you press up, not lean back.'],
    tip: 'Film from the front or side with your hands in frame at the top.',
  },
  bench: {
    signals: [['elbow', -1], ['shoulder', -1]], effort: 'back', lower: 0.8, even: true,
    ends: [bendDeep('BOTTOM', 'Lower the bar until it lightly touches your chest, or until your elbows are level with your torso.'), lockout('Press until your arms are straight before starting the next rep.')],
    tip: 'Film from the side or from behind your head, with your hands and elbows in frame.',
  },
  'chest-press': {
    signals: [['elbow', -1], ['shoulder', -1]], effort: 'back', lower: 0.8, even: true,
    ends: [bendDeep('STRETCH', 'Let the handles come back until your hands are about level with your chest.'), lockout('Press until your arms are nearly straight.')],
    swing: [20, 'Keep your upper back on the pad the whole set.'], tip: 'Film from the side with your arms in frame.',
  },
  'push-up': {
    signals: [['elbow', -1]], effort: 'back', lower: 0.7,
    ends: [bendDeep('DEPTH', 'Lower until your chest is a fist’s height off the floor. Put your hands on a bench if you can’t get there.'), lockout('Push the floor away until your arms are straight.'),
      { id: 'body', area: 'BODY LINE', when: 'turn', joint: 'body', atLeast: 153, bad: ['Your hips sag or pike', 'at the bottom'], cue: 'Squeeze your glutes and brace, so your body stays in one line from shoulders to heels.', good: ['Your body stays', 'in one line.'], keep: 'That brace is half the exercise. Keep it.' }],
    tip: 'Film from the side with your whole body in frame.',
  },
  dip: {
    signals: [['elbow', -1]], effort: 'back', lower: 0.8,
    ends: [bendDeep('DEPTH', 'Lower until your upper arms are about level with the floor, no further than feels comfortable.'), lockout('Push all the way up to straight arms.')],
    tip: 'Film from the side with your arms and torso in frame.',
  },
  fly: {
    signals: [['open', 1]], effort: 'back', lower: 0.8, even: true,
    steady: [{ id: 'elbows', area: 'ELBOWS', joint: 'elbow', limit: 45, bad: ['Your elbows bend', 'as you move'], what: 'your elbows bent', cue: 'Set a soft elbow bend and hold it, as if hugging a barrel. If it turns into a press, go lighter.', good: ['Your elbow angle', 'stays fixed.'], keep: 'That keeps the work on your chest, not your triceps.' }],
    tip: 'Film from the front with both arms in frame.',
  },
  'rear-fly': {
    signals: [['open', 1]], effort: 'out', lower: 0.8, even: true,
    steady: [{ id: 'elbows', area: 'ELBOWS', joint: 'elbow', limit: 45, bad: ['Your elbows bend', 'as you lift'], what: 'your elbows bent', cue: 'Keep a soft, fixed elbow bend and lead with your elbows. If it turns into a row, go lighter.', good: ['Your elbow angle', 'stays fixed.'], keep: 'That keeps the work on your rear delts.' }],
    swing: [20, SWING_PULL], tip: 'Film from the front or back with both arms in frame.',
  },
  'side-raise': {
    signals: [['shoulder', 1]], effort: 'out', lower: 0.8, even: true,
    ends: [{ id: 'height', area: 'HEIGHT', when: 'turn', joint: 'shoulder', atLeast: 65, bad: ['Your arms stop', 'below shoulder height'], cue: 'Raise until your hands are about level with your shoulders. Drop the weight if you can’t get there cleanly.', good: ['You raise', 'to shoulder height.'], keep: 'That’s high enough. Going higher adds nothing you need.' }],
    swing: [15, SWING_STAND], tip: 'Film from the front with both arms in frame.',
  },
  'front-raise': {
    signals: [['shoulder', 1]], effort: 'out', lower: 0.8, even: true,
    ends: [{ id: 'height', area: 'HEIGHT', when: 'turn', joint: 'shoulder', atLeast: 65, bad: ['Your arms stop', 'below shoulder height'], cue: 'Raise until your hands are level with your shoulders.', good: ['You raise', 'to shoulder height.'], keep: 'Stop there and lower slowly.' }],
    swing: [15, SWING_STAND], tip: 'Film from the side with your whole body in frame.',
  },
  pulldown: {
    signals: [['elbow', -1], ['shoulder', -1]], effort: 'out', lower: 1, even: true,
    ends: [fullStretch('Let the bar rise until your arms are straight and you feel your lats stretch, then pull.')],
    hands: { atMost: 0.45, bad: ['The bar stops', 'too high'], cue: 'Pull until the bar is around chin height, driving your elbows down toward your back pockets.', good: ['You pull', 'the bar all the way down.'], keep: 'Chin height or lower is all you need.' },
    swing: [20, 'Set a slight lean back and hold it. If you have to rock to move the bar, drop the weight a step.'],
    tip: 'Film from the back or side with your hands in frame at the top.',
  },
  'pull-up': {
    signals: [['elbow', -1], ['shoulder', -1]], effort: 'out', lower: 1, even: true,
    ends: [fullStretch('Lower until your arms are straight before the next rep.')],
    hands: { atMost: 0.4, bad: ['Your chin doesn’t', 'reach the bar'], cue: 'Pull until your chin clears the bar. Use a band or assisted machine to get full reps.', good: ['You pull', 'all the way up.'], keep: 'Full reps count for more than extra half reps.' },
    swing: [22, 'Squeeze your glutes and keep your legs still, so your back does the work.'],
    tip: 'Film from the back or front with your hands and hips in frame.',
  },
  row: {
    signals: [['elbow', -1], ['shoulder', -1], ['lean', -1]], effort: 'out', lower: 0.8, even: true,
    ends: [fullStretch('Let your arms go straight and your shoulder blades spread before each pull.'),
      { id: 'squeeze', area: 'SQUEEZE', when: 'turn', joint: 'elbow', atMost: 115, bad: ['The pull stops', 'short of your body'], cue: 'Pull until your elbows pass your ribs, and hold for one count.', good: ['You pull', 'all the way in.'], keep: 'Elbows past your ribs on every rep. Keep it.' }],
    swing: [18, SWING_PULL], tip: 'Film from the side, so your arms and torso can both be seen.',
  },
  'face-pull': {
    signals: [['elbow', -1]], effort: 'out', lower: 0.8, even: true, ends: [fullStretch('Let your arms go straight before each pull.')], swing: [18, SWING_PULL],
    tip: 'Film from the side with your arms in frame.',
  },
  'upright-row': { signals: [['elbow', -1], ['shoulder', 1]], effort: 'out', lower: 0.8, even: true, ends: [fullStretch('Lower until your arms are straight.')], swing: [15, SWING_STAND], tip: 'Film from the front with your arms in frame.' },
  'straight-arm-pulldown': {
    signals: [['shoulder', -1]], effort: 'out', lower: 0.8, swing: [22, SWING_PULL],
    steady: [{ id: 'elbows', area: 'ELBOWS', joint: 'elbow', limit: 45, bad: ['Your elbows bend', 'as you pull'], what: 'your elbows bent', cue: 'Lock in a soft elbow bend and sweep the weight in an arc. If your elbows bend, your triceps take over.', good: ['Your elbow angle', 'stays fixed.'], keep: 'That keeps the work on your lats.' }],
    tip: 'Film from the side with your arms in frame.',
  },
  shrug: { signals: [['shrug', 1]], effort: 'out', lower: 0, swing: [12, SWING_STAND], tip: 'Film from the front, close enough that your upper body fills the frame.' },
  curl: {
    signals: [['elbow', -1]], effort: 'out', lower: 0.8, even: true,
    ends: [fullStretch('Lower until your arms are straight. That’s the part most people skip.'),
      { id: 'squeeze', area: 'TOP OF THE CURL', when: 'turn', joint: 'elbow', atMost: 85, bad: ['The curl stops', 'too early'], cue: 'Curl until your forearms are close to your upper arms.', good: ['You curl', 'all the way up.'], keep: 'Full curls on every rep. Keep it.' }],
    steady: [{ id: 'elbows', area: 'ELBOWS', joint: 'shoulder', limit: 38, bad: ['Your elbows drift', 'as you curl'], what: 'your upper arms moved', cue: 'Pin your elbows to your sides and move only your forearms.', good: ['Your elbows stay', 'pinned.'], keep: 'That keeps the work on your biceps.' }],
    swing: [15, SWING_STAND], tip: 'Film from the side with your whole upper body in frame.',
  },
  pushdown: {
    signals: [['elbow', 1]], effort: 'out', lower: 0.8, even: true,
    ends: [{ id: 'lockout', area: 'LOCKOUT', when: 'turn', joint: 'elbow', atLeast: 145, bad: ['Your arms don’t', 'straighten at the bottom'], cue: 'Push until your arms are straight and squeeze for one count.', good: ['Your arms straighten', 'at the bottom.'], keep: 'That last bit of lockout is where your triceps work hardest.' }],
    steady: [{ id: 'elbows', area: 'ELBOWS', joint: 'shoulder', limit: 32, bad: ['Your elbows drift', 'as you push'], what: 'your upper arms moved', cue: 'Pin your elbows to your sides. If they swing forward, your shoulders are helping.', good: ['Your elbows stay', 'pinned.'], keep: 'That keeps the work on your triceps.' }],
    swing: [18, SWING_STAND], tip: 'Film from the side with your whole upper body in frame.',
  },
  'overhead-extension': {
    signals: [['elbow', -1]], effort: 'back', lower: 0.8,
    ends: [bendDeep('STRETCH', 'Lower until your elbows are bent to about 90° or more, for a full triceps stretch.', 108), lockout('Straighten your arms fully at the end of each rep.')],
    steady: [{ id: 'elbows', area: 'ELBOWS', joint: 'shoulder', limit: 38, bad: ['Your elbows drift', 'as you extend'], what: 'your upper arms moved', cue: 'Keep your upper arms still and move only your forearms.', good: ['Your upper arms', 'stay still.'], keep: 'That keeps the work on your triceps.' }],
    tip: 'Film from the side with your arms in frame.',
  },
  crunch: { signals: [['hip', -1], ['lean', 1]], effort: 'out', lower: 0.7, tip: 'Film from the side with your torso and hips in frame.' },
  'leg-raise': { signals: [['hip', -1]], effort: 'out', lower: 0.8, swing: [25, 'Stop your body swinging before each rep. Curl your hips up instead of throwing your legs.'], tip: 'Film from the side with your whole body in frame.' },
};

const SIGNAL_JOINT: Partial<Record<SignalId, Joint>> = { elbow: 'elbow', shoulder: 'shoulder', hip: 'hip', knee: 'knee' };

/** The signal and reps for a pattern, or no reps when the movement can't be seen in this video. */
export function countReps(m: Measures, pattern: keyof typeof SPECS): { id: SignalId; dir: 1 | -1; reps: Rep[] } {
  const spec = SPECS[pattern];
  for (const [id, dir] of spec.signals) {
    const j = SIGNAL_JOINT[id];
    if (j && m.seen[j] < 0.55) continue; // hidden joints don't count reps
    const reps = trimEdges(m, findReps(signal(m, id), m.t, dir, MIN_SWING[id]));
    if (reps.length) return { id, dir, reps };
  }
  return { id: spec.signals[0][0], dir: spec.signals[0][1], reps: [] };
}

export function analyzeMove(track: PoseTrack, pattern: keyof typeof SPECS, name = PATTERN_NAME[pattern], m = measure(track)): FormResult {
  const spec = SPECS[pattern];
  const detected = track.frames.filter((f) => f.pts).length;
  const meta = { frames: m.n, seconds: m.n ? m.t[m.n - 1] - m.t[0] : 0, detected };
  const base = { lift: pattern, name, view: m.view, side: m.side, meta } as const;
  const fail = (problem: string): FormResult => ({
    ...base, ok: false, problem, reps: [], cards: [{
      id: 'cant-judge', tone: 'info', tag: "CAN'T JUDGE YET", area: 'THIS VIDEO', head: problem, hi: '',
      evidence: [{ b: 'ROVYM only judges what it can see clearly,', t: 'so it would rather say nothing than guess.' }],
      tryLabel: 'TRY THIS', tryText: `${spec.tip} Or change the exercise if this isn’t the right one.`,
    }],
  });
  if (m.n < 15 || meta.seconds < 1.5) return fail('This video is too short to judge.');
  if (detected / m.n < 0.6) return fail("ROVYM couldn't find you in most of this video.");

  const { id, dir, reps: found } = countReps(m, pattern);
  const n = found.length;
  if (!n) return fail(`No clear ${name.toLowerCase()} reps found in this video.`);
  const g = signal(m, id).map((v) => v * dir);
  const swingOf = (y: number[], r: Rep) => { const v = y.slice(r.s, r.e + 1).filter(Number.isFinite); return v.length >= 5 ? pct(v, 92) - pct(v, 8) : NaN; };

  const reps: RepMetrics[] = found.map((r, i) => {
    // Time spent moving, leaving out pauses at either end.
    const cross = (a: number, b: number) => {
      const y0 = g[a], y1 = g[b];
      let s = a, e = b;
      for (let k = a; k <= b; k++) { if (Math.abs(g[k] - y0) <= 0.12 * Math.abs(y1 - y0)) s = k; else if (Math.abs(g[k] - y1) <= 0.12 * Math.abs(y1 - y0)) { e = k; break; } }
      return Math.max(0.05, m.t[e] - m.t[s]) / EASED;
    };
    const out = cross(r.s, r.k), back = cross(r.k, r.e);
    return {
      rep: i + 1, start: m.t[r.s], bottom: m.t[r.k], end: m.t[r.e],
      up: spec.effort === 'out' ? out : back, down: spec.effort === 'out' ? back : out,
      range: g[r.k] - (g[r.s] + g[r.e]) / 2, swing: swingOf(m.lean, r),
    };
  });

  const watch: FormCard[] = [], good: FormCard[] = [];
  const need = Math.max(1, Math.ceil(n * 0.3)); // a fault has to show on about a third of the reps
  const of = (k: number) => `on ${k} of ${n} rep${n > 1 ? 's' : ''}.`;
  const enough = (v: number[]) => v.filter(Number.isFinite).length >= Math.ceil(n / 2);
  const add = (c: { id: string; area: string; bad: [string, string]; cue: string; good: [string, string]; keep: string; goodIf?: (v: number) => boolean }, vals: number[], over: (v: number) => boolean, worse: (a: number, b: number) => boolean,
    say: (v: number) => string, at: (i: number) => number) => {
    if (!enough(vals)) return;
    const hit = vals.map((v, i) => ({ v, i })).filter((x) => Number.isFinite(x.v) && over(x.v));
    const mid = median(vals);
    if (hit.length >= need) {
      const w = hit.reduce((a, b) => (worse(b.v, a.v) ? b : a));
      watch.push({
        id: c.id, tone: 'watch', tag: 'WATCH', area: c.area, head: `${c.bad[0]}${c.bad[1] ? ` ${c.bad[1]}` : ''}`, hi: of(hit.length),
        evidence: hit.slice(0, 3).map((x) => ({ b: `Rep ${x.i + 1}:`, t: say(x.v) })),
        tryLabel: 'CUE', tryText: c.cue, at: { t: at(w.i), rep: w.i + 1 },
      });
    } else if (!over(mid) && (c.goodIf?.(mid) ?? true)) {
      const seen = vals.map((v, i) => ({ v, i })).filter((x) => Number.isFinite(x.v));
      const r = seen.reduce((a, b) => (Math.abs(b.v - mid) < Math.abs(a.v - mid) ? b : a));
      good.push({
        id: c.id, tone: 'working', tag: 'WORKING', area: c.area, head: c.good[0], hi: c.good[1],
        evidence: [{ b: 'Typical rep:', t: say(mid) }], tryLabel: 'KEEP IT', tryText: c.keep, at: { t: at(r.i), rep: r.i + 1 },
      });
    }
  };

  for (const c of spec.ends ?? []) {
    const open = c.atLeast !== undefined;
    // Ends are read over a short window around the moment, and the kinder of the two estimates is used.
    const read = (y: number[], k: number) => { const v = y.slice(Math.max(0, k - 2), k + 3).filter(Number.isFinite); return v.length ? (open ? Math.max(...v) : Math.min(...v)) : NaN; };
    const vals = found.map((r) => {
      const k = c.when === 'turn' ? r.k : r.s;
      const v = [read(m.a3[c.joint], k), read(m.a2[c.joint], k)].filter(Number.isFinite);
      return v.length ? (open ? Math.max(...v) : Math.min(...v)) : NaN;
    });
    const part = c.joint === 'body' ? 'body line' : `${c.joint} angle`;
    add(c, vals, (v) => (open ? v < c.atLeast! : v > c.atMost!), (a, b) => (open ? a < b : a > b),
      (v) => `${part} about ${Math.round(v / 5) * 5}°${open ? ' (180° is straight)' : ''}`, (i) => m.t[c.when === 'turn' ? found[i].k : found[i].s]);
  }
  if (spec.hands) {
    const c = spec.hands;
    const vals = found.map((r) => { const v = m.hands.slice(Math.max(0, r.k - 2), r.k + 3).filter(Number.isFinite); return v.length ? Math.min(...v) : NaN; });
    add({ id: 'hands', area: 'FULL PULL', ...c }, vals, (v) => v > c.atMost, (a, b) => a > b,
      (v) => (v > 0.45 ? 'your hands stopped well above your shoulders' : v > 0.15 ? 'your hands got to about chin height' : 'your hands got to about shoulder height'), (i) => m.t[found[i].k]);
  }
  for (const c of spec.steady ?? []) {
    const vals = found.map((r) => { const v = [swingOf(m.a3[c.joint], r), swingOf(m.a2[c.joint], r)].filter(Number.isFinite); return v.length ? Math.min(...v) : NaN; });
    add(c, vals, (v) => v > c.limit, (a, b) => a > b, (v) => `${c.what} by about ${Math.round(v / 5) * 5}°`, (i) => m.t[found[i].k]);
  }
  if (spec.swing) {
    const [limit, cue] = spec.swing;
    add({ id: 'swing', area: 'TORSO', bad: ['Your torso swings', ''], cue, good: ['Your torso stays', 'steady.'], keep: 'The target muscles are doing the work, not momentum.', goodIf: (v) => v <= limit * 0.75 },
      reps.map((r) => r.swing), (v) => v > limit, (a, b) => a > b, (v) => `your torso moved about ${Math.max(5, Math.round(v / 5) * 5)}°`, (i) => m.t[found[i].k]);
  }

  // Range getting smaller as the set goes on.
  if (n >= 4) {
    const best = median([...reps].sort((a, b) => b.range - a.range).slice(0, 3).map((r) => r.range));
    const late = reps.filter((r) => r.rep > n / 2 && r.range < best * 0.78);
    if (late.length >= Math.max(2, Math.ceil(n * 0.2))) {
      const w = late.reduce((a, b) => (b.range < a.range ? b : a));
      watch.push({
        id: 'range', tone: 'watch', tag: 'WATCH', area: 'RANGE', head: 'Your range shrinks', hi: 'late in the set.',
        evidence: late.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: `${Math.round((r.range / best) * 100)}% of your fullest reps` })),
        tryLabel: 'CUE', tryText: 'End the set when the range starts to shrink, or drop the weight about 5–10%.', at: { t: w.bottom, rep: w.rep },
      });
    } else {
      const least = Math.min(...reps.map((r) => r.range / best));
      if (least >= 0.8) good.push({
        id: 'range', tone: 'working', tag: 'WORKING', area: 'RANGE', head: 'Every rep', hi: 'covers the same range.',
        evidence: [{ b: 'Shortest rep:', t: `${Math.min(100, Math.round(least * 100))}% of your fullest reps` }],
        tryLabel: 'KEEP IT', tryText: 'Matching reps make your progress easy to trust. Keep it.', at: { t: reps[n - 1].bottom, rep: n },
      });
    }
  }

  // Lowering speed.
  if (spec.lower) {
    const lower = median(reps.map((r) => r.down));
    const fastest = reps.reduce((a, b) => (b.down < a.down ? b : a));
    const at = { t: spec.effort === 'out' ? fastest.bottom : fastest.start, rep: fastest.rep };
    if (lower < spec.lower * 0.8) {
      watch.push({
        id: 'tempo', tone: 'watch', tag: 'WATCH', area: 'TEMPO', head: 'The weight comes back', hi: 'too fast.',
        evidence: [{ b: `About ${lower.toFixed(1)} s`, t: 'on the easy half of a typical rep' }],
        tryLabel: 'CUE', tryText: 'Take about two seconds on the way back. Control there is free extra work for the muscle.', at,
      });
    } else if (lower >= spec.lower) {
      good.push({
        id: 'tempo', tone: 'working', tag: 'WORKING', area: 'TEMPO', head: 'You control', hi: 'the way back.',
        evidence: [{ b: `About ${lower.toFixed(1)} s`, t: 'on the easy half of a typical rep' }],
        tryLabel: 'KEEP IT', tryText: 'Keep that control on the last few reps, when it’s easiest to let go.', at,
      });
    }
  }

  // Left and right, only from straight in front or behind.
  if (spec.even && (m.view === 'front' || m.view === 'back')) {
    const travel = found.map((r) => m.handSide.map((y) => swingOf(y, r)));
    const diff = travel.map(([l, r]) => (Math.min(l, r) > 0.15 ? (l - r) / Math.max(l, r) : NaN));
    const d = median(diff);
    if (enough(diff) && Math.abs(d) >= 0.3) {
      const w = diff.reduce((b, v, i) => (Math.abs(v) > Math.abs(diff[b] || 0) ? i : b), 0);
      watch.push({
        id: 'even', tone: 'watch', tag: 'WATCH', area: 'LEFT AND RIGHT', head: `Your ${d > 0 ? 'right' : 'left'} hand`, hi: 'travels less.',
        evidence: [{ b: `About ${Math.round(Math.abs(d) * 100)}% less`, t: 'than the other side on a typical rep' }],
        tryLabel: 'CUE', tryText: 'Check that you’re centred and your grip is even. If it keeps happening, add some single-arm sets.', at: { t: reps[w].bottom, rep: w + 1 },
      });
    }
  }

  // A slow last rep.
  if (n >= 3) {
    const first = (reps[0].up + reps[1].up) / 2, last = reps[n - 1];
    // The whole trip from turning point to finish has to be slower too, so one jittery frame can't cause this.
    const trip = (r: RepMetrics) => (spec.effort === 'out' ? r.bottom - r.start : r.end - r.bottom);
    if (last.up >= first * 1.6 && last.up - first >= 0.4 && trip(last) >= ((trip(reps[0]) + trip(reps[1])) / 2) * 1.4) watch.push({
      id: 'speed', tone: 'info', tag: 'NOTE', area: 'SPEED', head: 'Your last rep', hi: `took ${(last.up / first).toFixed(1)}× as long.`,
      evidence: [{ b: `Reps 1–2: ${first.toFixed(1)} s`, t: 'on the hard half' }, { b: `Rep ${n}: ${last.up.toFixed(1)} s`, t: '' }],
      tryLabel: 'READ IT', tryText: "That's close to your limit. Fine for a last set; stop there if form slipped on that rep.", at: { t: last.bottom, rep: n },
    });
  }

  // Say what couldn't be seen, so a short list of verdicts isn't mistaken for a clean bill of health.
  const usesArms = [...(spec.ends ?? []), ...(spec.steady ?? [])].some((c) => c.joint === 'elbow');
  if (usesArms && m.seen.elbow < 0.55) {
    watch.push({
      id: 'hidden', tone: 'info', tag: 'NOT CHECKED', area: 'ARMS', head: 'Your hands are hidden', hi: 'from this angle.',
      evidence: [{ b: 'Reps were counted', t: `from your ${id === 'lean' ? 'torso' : id}, so arm range wasn’t judged` }],
      tryLabel: 'NEXT TIME', tryText: spec.tip,
    });
  }
  return { ...base, ok: true, reps, cards: [...watch, ...good] };
}

// ---------- small maths ----------

const sub = (a: P3, b: P3): P3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: P3, b: P3): P3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mid = (a: P3, b: P3): P3 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const dot = (a: P3, b: P3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: P3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: P3): P3 => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
function angle(a: P3, b: P3, c: P3): number {
  const u = sub(a, b), v = sub(c, b), l = len(u) * len(v);
  return l > 0 ? Math.acos(Math.max(-1, Math.min(1, dot(u, v) / l))) * RAD : NaN;
}
const mean = (v: number[]) => { const f = v.filter(Number.isFinite); return f.length ? f.reduce((a, b) => a + b, 0) / f.length : NaN; };
export const median = (v: number[]) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); if (!s.length) return NaN; const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
export const pct = (v: number[], p: number) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.round((p / 100) * (s.length - 1))] : NaN; };

/** Removes single-frame jumps (median of 5), smooths lightly, and bridges gaps of up to 5 frames. */
function clean(y: number[]): number[] {
  const f = y.slice();
  for (let k = 0; k < f.length; k++) {
    if (Number.isFinite(f[k])) continue;
    let j = k;
    while (j < f.length && !Number.isFinite(f[j])) j++;
    if (k > 0 && j < f.length && j - k <= 5) for (let i = k; i < j; i++) f[i] = f[k - 1] + ((f[j] - f[k - 1]) * (i - k + 1)) / (j - k + 1);
    k = j;
  }
  const med = f.map((v, k) => (Number.isFinite(v) ? median(f.slice(Math.max(0, k - 2), k + 3)) : NaN));
  return med.map((v, k) => (Number.isFinite(v) ? mean(med.slice(Math.max(0, k - 1), k + 2)) : NaN));
}
