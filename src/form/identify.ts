// Works out which exercise a video shows from how the body moves. Some exercises look the same to body tracking
// (a shoulder press and a lat pulldown trace the same path; the difference is the machine), so this returns a short
// list and says whether the first one is a safe bet. When it isn't, the app asks instead of guessing.

import { analyzeForm } from './analyze';
import { PATTERN_NAME, patternFor, type Exercise, type PatternId } from './catalog';
import { analyzeMove, findReps, measure, median, pct, signal, trimEdges, type Measures, type Rep } from './moves';
import type { FormResult, PoseTrack } from './types';

export interface Guess { patterns: PatternId[]; sure: boolean }

/** How much everything moves during a typical rep, and where the body is while it happens. */
export interface Features {
  reps: number;
  elbow: number; shoulder: number; open: number; hip: number; knee: number; lean: number; spread: number;
  /** the arms were visible enough to use */
  arms: boolean;
  legs: boolean;
  /** torso from upright, 0–180 (90 = flat) */
  tilt: number;
  /** hands above the shoulders, highest and lowest point, in torso lengths */
  handsHigh: number; handsLow: number;
  /** how far hands, shoulders and hips travel up and down in the picture */
  handMove: number; shoulderMove: number; hipMove: number;
  hipMid: number; kneeMid: number;
  elbowClosed: number;
  /** elbows straighten as the arms open away from the body (+) or come in (-) */
  link: number;
  sideways: number;
  /** difference between the two knees at the bottom, degrees; and how far apart the feet are */
  kneeGap: number; stance: number;
}

export function features(m: Measures): Features | null {
  // The set is wherever the most regular movement is.
  let best: Rep[] = [], bestScore = 0;
  for (const [id, min, usable] of [['elbow', 35, m.seen.elbow], ['knee', 30, m.seen.knee], ['hip', 28, m.seen.hip], ['shoulder', 28, m.seen.shoulder], ['open', 45, m.seen.elbow], ['spread', 20, m.seen.knee], ['lean', 12, 1]] as const) {
    if (usable < 0.55) continue;
    const y = signal(m, id);
    for (const dir of [1, -1] as const) {
      const reps = trimEdges(m, findReps(y, m.t, dir, min));
      const covered = reps.reduce((s, r) => s + m.t[r.e] - m.t[r.s], 0);
      const size = median(reps.map((r) => Math.abs(y[r.k] - y[r.s]))) / min;
      const score = reps.length ? covered * Math.min(size, 2.5) : 0;
      if (score > bestScore * 1.05) { best = reps; bestScore = score; }
    }
  }
  if (!best.length) return null;
  const over = (y: number[], f: (v: number[]) => number) => median(best.map((r) => { const v = y.slice(r.s, r.e + 1).filter(Number.isFinite); return v.length >= 5 ? f(v) : NaN; }));
  const swing = (y: number[]) => over(y, (v) => pct(v, 95) - pct(v, 5)) || 0;
  const link = median(best.map((r) => {
    const a = m.a3.elbow.slice(r.s, r.e + 1), b = m.a3.shoulder.slice(r.s, r.e + 1);
    const ma = median(a), mb = median(b);
    let n = 0, da = 0, db = 0;
    a.forEach((v, i) => { if (Number.isFinite(v) && Number.isFinite(b[i])) { n += (v - ma) * (b[i] - mb); da += (v - ma) ** 2; db += (b[i] - mb) ** 2; } });
    return da && db ? n / Math.sqrt(da * db) : NaN;
  }));
  return {
    reps: best.length,
    elbow: swing(m.a3.elbow), shoulder: swing(m.a3.shoulder), open: swing(m.open), hip: swing(m.a3.hip), knee: swing(m.a3.knee), lean: swing(m.lean), spread: swing(m.spread),
    arms: m.seen.elbow >= 0.55, legs: m.seen.knee >= 0.55,
    tilt: Math.abs(over(m.lean, median)),
    handsHigh: over(m.hands, (v) => pct(v, 95)), handsLow: over(m.hands, (v) => pct(v, 5)),
    handMove: swing(m.handY), shoulderMove: swing(m.shoulderY), hipMove: swing(m.hipY),
    hipMid: over(m.a3.hip, (v) => pct(v, 80)), kneeMid: over(m.a3.knee, (v) => pct(v, 80)),
    elbowClosed: over(m.a3.elbow, (v) => pct(v, 5)),
    link: link || 0, sideways: over(m.sideways, (v) => pct(v, 90)),
    kneeGap: median(best.map((r) => Math.abs(m.knees[0][r.k] - m.knees[1][r.k]))), stance: over(m.stance, (v) => pct(v, 80)),
  };
}

export function identify(track: PoseTrack, m = measure(track)): Guess {
  const f = features(m);
  if (!f) return { patterns: [], sure: false };
  const ask = (...patterns: PatternId[]): Guess => ({ patterns, sure: false });
  const sure = (...patterns: PatternId[]): Guess => ({ patterns, sure: true });
  const lying = f.tilt > 60;

  // ----- legs and hips do the work -----
  const legWork = f.legs && (f.knee >= 35 || f.hip >= 35);
  const armWork = f.arms && f.elbow >= 40 && f.elbow > Math.max(f.knee, f.hip);
  if (legWork && !armWork) {
    if (f.hipMove < 0.18) {
      // The hips stay put, so the legs are moving a weight (or the torso is moving over fixed hips).
      if (f.knee >= 40 && f.hip < 28) return ask('leg-extension', 'leg-curl');
      if (f.knee >= 35) return lying ? ask('leg-press', 'leg-raise', 'leg-curl') : ask('leg-press', 'leg-extension', 'leg-curl');
      if (f.lean >= 30) return f.kneeMid > 140 ? ask('hinge', 'hip-extension', 'crunch') : ask('crunch', 'hip-extension', 'hinge');
      return ask('leg-raise', 'crunch', 'hip-thrust');
    }
    if (lying && f.lean < 45) return ask('hip-thrust', 'leg-raise', 'push-up');
    const handsUp = f.handsLow > -0.75; // hands near the shoulders the whole time
    if (f.kneeGap >= 30 && f.stance >= 1.1) return ask('lunge', 'squat');
    if (f.knee < 45 && f.hip >= 35) return handsUp ? ask('hinge', 'squat') : ask('hinge', 'deadlift');
    if (!handsUp && f.arms && f.lean >= 15) return f.knee >= 60 ? ask('deadlift', 'squat', 'lunge', 'hinge') : ask('deadlift', 'hinge', 'squat');
    if (f.knee >= 60 && f.hip >= 45 && handsUp && f.kneeGap < 22) return sure('squat', 'lunge', 'leg-press');
    return ask('squat', 'lunge', 'deadlift', 'hinge');
  }
  if (f.legs && f.spread >= 25 && f.elbow < 30 && f.hipMove < 0.2) return ask('hip-spread');

  // ----- arms hidden: all that can be seen is the torso -----
  if (!f.arms) return f.lean >= 12 ? ask('row', 'hip-extension', 'crunch', 'chest-press') : ask('row', 'chest-press', 'curl', 'pushdown');

  // ----- arms do the work -----
  if (f.elbow >= 32) {
    const bodyMoves = f.shoulderMove > 0.3 && f.shoulderMove > f.handMove * 1.3;
    if (lying) {
      if (bodyMoves) return sure('push-up', 'dip');
      return f.shoulder < 20 ? ask('overhead-extension', 'bench') : ask('bench', 'row', 'overhead-extension', 'fly');
    }
    if (f.handsHigh > 0.55) {
      if (bodyMoves) return sure('pull-up', 'pulldown');
      if (f.shoulder < 22) return ask('overhead-extension', 'overhead-press', 'pulldown');
      return ask(...(f.shoulderMove > 0.06 * Math.max(1, f.handMove) && f.handsLow < 0.25 ? ['pulldown', 'overhead-press'] as const : ['overhead-press', 'pulldown'] as const), 'overhead-extension');
    }
    if (bodyMoves) return ask('dip', 'push-up');
    if (f.tilt > 30) return f.shoulder >= 20 ? ask('row', 'rear-fly', 'pushdown') : ask('pushdown', 'row', 'curl');
    // The upper arm barely moves: elbow-only work. A curl closes the elbow much further than a pushdown.
    if (f.shoulder < 28 && f.handsHigh < 0.3) return f.elbowClosed < 62 ? ask('curl', 'pushdown') : ask('pushdown', 'curl', 'row');
    if (f.handsLow < -0.7 && f.link < 0) return ask('upright-row', 'curl', 'row');
    return ask('row', 'chest-press', 'face-pull', 'upright-row');
  }
  // Arms sweeping together and apart at chest height, without rising or dropping much.
  if (f.open >= 45 && f.handMove < 0.5) return ask('fly', 'rear-fly', 'side-raise');
  if (f.shoulder >= 25) {
    if (f.handsHigh > 0.5) return ask('straight-arm-pulldown', 'side-raise', 'front-raise');
    if (f.tilt > 40) return ask('rear-fly', 'fly', 'straight-arm-pulldown');
    if (f.handMove > 0.5) return f.sideways > 0.65 ? ask('side-raise', 'front-raise', 'straight-arm-pulldown') : ask('front-raise', 'straight-arm-pulldown', 'side-raise');
    return ask('fly', 'rear-fly', 'side-raise');
  }
  if (f.lean >= 15) return ask('crunch', 'hip-extension', 'row');
  return ask();
}

/**
 * What to offer the user. When the video came from a Hevy workout, the exercises logged that day settle most
 * look-alikes: if exactly one of them fits the movement, that's the answer.
 */
export function shortlist(guess: Guess, logged: string[] = []): { pick: Exercise | null; choices: Exercise[] } {
  const guesses = guess.patterns.map((pattern) => ({ name: PATTERN_NAME[pattern], pattern }));
  const known = [...new Set(logged)].map((name) => ({ name, pattern: patternFor(name) })).filter((e): e is Exercise => !!e.pattern);
  const fits = known.filter((e) => guess.patterns.includes(e.pattern)).sort((a, b) => guess.patterns.indexOf(a.pattern) - guess.patterns.indexOf(b.pattern));
  if (fits.length === 1) return { pick: fits[0], choices: fits };
  if (fits.length) return { pick: null, choices: fits.slice(0, 5) };
  if (guess.sure) return { pick: guesses[0], choices: guesses };
  return { pick: null, choices: [...guesses, ...known].slice(0, 5) };
}

/** Runs the right check for an exercise. */
export function checkForm(track: PoseTrack, ex: Exercise): FormResult {
  if (ex.pattern !== 'squat' && ex.pattern !== 'deadlift') return analyzeMove(track, ex.pattern, ex.name);
  const r = analyzeForm(track, ex.pattern);
  // Where the bar sits over the feet only makes sense with a bar on the back.
  const bar = ex.pattern !== 'squat' || !/goblet|bodyweight|front|zercher|overhead/i.test(ex.name);
  const cards = bar ? r.cards : r.cards.filter((c) => c.id !== 'balance');
  return { ...r, cards: cards.length ? cards : r.cards, name: ex.name };
}
