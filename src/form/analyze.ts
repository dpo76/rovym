// ROVYM form check: turns body points from a video into rep-by-rep verdicts.
// Every number on a card is measured from the video. Nothing is invented, and when the
// video can't be judged (wrong angle, body out of frame, no reps), ROVYM says so.

import { P, type FormCard, type FormResult, type Lift, type PoseTrack, type RepMetrics, type View } from './types';

type XY = { x: number; y: number };
type Series = (XY | null)[];

const MIN_VIS = 0.35;
const RAD = 180 / Math.PI;

export const FILMING_TIPS =
  'Film from the side, front or back, with the phone at hip height about 3 m (10 ft) away. Keep your whole body in frame, feet included, in good light. The side view checks the most.';

export function analyzeForm(track: PoseTrack, lift: Lift): FormResult {
  const { frames, width: W, height: H } = track;
  const detected = frames.filter((f) => f.pts).length;
  const seconds = frames.length ? frames[frames.length - 1].t - frames[0].t : 0;
  const meta = { frames: frames.length, seconds, detected };

  const fail = (problem: string, side: 'left' | 'right' = 'left'): FormResult => ({
    lift, ok: false, problem, reps: [], side, meta,
    cards: [{
      id: 'cant-judge', tone: 'info', tag: "CAN'T JUDGE YET", area: 'THIS VIDEO',
      head: problem, hi: '',
      evidence: [{ b: 'ROVYM only judges what it can see clearly,', t: 'so it would rather say nothing than guess.' }],
      tryLabel: 'TRY THIS', tryText: FILMING_TIPS,
    }],
  });

  if (frames.length < 15 || seconds < 1.5) return fail('This video is too short to judge.');
  if (detected / frames.length < 0.6) return fail("ROVYM couldn't find you in most of this video.");

  // Pick the side facing the camera: its joints are seen more clearly.
  const sideScore = (ids: number[]) => frames.reduce((s, f) => s + (f.pts ? ids.reduce((a, i) => a + (f.pts![i]?.v ?? 0), 0) : 0), 0);
  const side: 'left' | 'right' =
    sideScore([P.lShoulder, P.lHip, P.lKnee, P.lAnkle]) >= sideScore([P.rShoulder, P.rHip, P.rKnee, P.rAnkle]) ? 'left' : 'right';
  const L = side === 'left';
  const id = {
    sh: L ? P.lShoulder : P.rShoulder, wr: L ? P.lWrist : P.rWrist, hip: L ? P.lHip : P.rHip,
    knee: L ? P.lKnee : P.rKnee, ank: L ? P.lAnkle : P.rAnkle, heel: L ? P.lHeel : P.rHeel, toe: L ? P.lToe : P.rToe,
  };

  const series = (i: number, minVis = MIN_VIS): Series =>
    smooth(fillGaps(frames.map((f) => {
      const p = f.pts?.[i];
      return p && p.v >= minVis ? { x: p.x * W, y: p.y * H } : null;
    }), 6));
  const sh = series(id.sh), wr = series(id.wr), hip = series(id.hip), knee = series(id.knee), ank = series(id.ank);
  const heel = series(id.heel, 0.5), toe = series(id.toe, 0.5);
  const t = frames.map((f) => f.t);

  // Whole body in frame, most of the time.
  const need = [sh, hip, knee, ank];
  const visible = frames.filter((_, k) => need.every((s) => s[k])).length / frames.length;
  if (visible < 0.6) return fail('Part of your body is out of frame or hidden for most of this video.', side);

  // Scale: leg length in pixels. Everything below is measured in leg lengths, so distance from the camera doesn't matter.
  const leg = median(frames.map((_, k) => (hip[k] && knee[k] && ank[k] ? dist(hip[k]!, knee[k]!) + dist(knee[k]!, ank[k]!) : NaN)));
  // Torso length while upright (bending over, or seen at an angle, makes it look shorter).
  const torso = percentile(frames.map((_, k) => (sh[k] && hip[k] ? dist(sh[k]!, hip[k]!) : NaN)), 80);
  if (!(leg > 0) || !(torso > 0)) return fail("ROVYM couldn't measure your legs and torso in this video.", side);

  // Side view check: from the side, left and right hips (and shoulders) line up.
  const spread = median(frames.map((f) => {
    if (!f.pts) return NaN;
    const a = f.pts[P.lHip], b = f.pts[P.rHip], c = f.pts[P.lShoulder], d = f.pts[P.rShoulder];
    if (!a || !b || !c || !d) return NaN;
    return (Math.abs(a.x - b.x) * W + Math.abs(c.x - d.x) * W) / 2 / torso;
  }));
  // Which view: from the side, left and right joints line up (real side footage reads about 0.15); straight on
  // from the front or back they're a full shoulder and hip width apart (about 0.7). A three-quarter view sits between.
  // Front or back: the lifter's left shoulder appears on the right of the picture when they face the camera.
  const facingCamera = median(frames.map((f) => (f.pts ? f.pts[P.lShoulder].x - f.pts[P.rShoulder].x + f.pts[P.lHip].x - f.pts[P.rHip].x : NaN))) > 0;
  const view: View = spread <= 0.25 ? 'side' : spread <= 0.33 ? 'angled' : spread <= 0.58 ? 'three-quarter' : facingCamera ? 'front' : 'back';
  if (view === 'three-quarter' || view === 'front' || view === 'back') {
    const fr = frontal(frames, W, H, lift, view);
    if (fr.problem) return fail(fr.problem, side);
    if (!fr.reps.length) {
      const other = frontal(frames, W, H, lift === 'squat' ? 'deadlift' : 'squat', view);
      if (other.reps.length) {
        return fail(lift === 'squat' ? 'This looks like a deadlift, not a squat. Change the exercise to Deadlift.' : 'This looks like a squat, not a deadlift. Change the exercise to Squat.', side);
      }
      return fail(lift === 'squat' ? 'No full squat reps found in this video.' : 'No full deadlift reps found in this video.', side);
    }
    return { lift, view, ok: true, reps: fr.reps, cards: fr.cards, side, meta };
  }
  const angled = view === 'angled';

  // Which way the lifter faces, from heel to toe (falls back to knee ahead of ankle when crouched).
  const fwd = Math.sign(median(frames.map((_, k) => (heel[k] && toe[k] ? toe[k]!.x - heel[k]!.x : NaN)))) ||
    Math.sign(median(frames.map((_, k) => (knee[k] && ank[k] ? knee[k]!.x - ank[k]!.x : NaN)))) || 1;

  const ctx: Ctx = { t, sh, wr, hip, knee, ank, heel, toe, leg, fwd, angled };
  const result = lift === 'squat' ? squat(ctx) : deadlift(ctx);
  if (!result.reps.length) {
    const other = lift === 'squat' ? deadlift(ctx) : squat(ctx);
    if (other.reps.length) {
      return fail(lift === 'squat' ? 'This looks like a deadlift, not a squat. Change the exercise to Deadlift.' : 'This looks like a squat, not a deadlift. Change the exercise to Squat.', side);
    }
    return fail(lift === 'squat' ? 'No full squat reps found in this video.' : 'No full deadlift reps found in this video.', side);
  }
  return { lift, view, ok: true, reps: result.reps, cards: result.cards, side, meta };
}

interface Ctx {
  t: number[];
  sh: Series; wr: Series; hip: Series; knee: Series; ank: Series; heel: Series; toe: Series;
  leg: number; fwd: number; angled: boolean;
}

// ---------- squat ----------

function squat(c: Ctx): { reps: RepMetrics[]; cards: FormCard[] } {
  const y = c.hip.map((p) => (p ? p.y / c.leg : NaN));
  const top = percentile(y, 5);
  const reps: RepMetrics[] = [];
  for (const seg of cycles(y, (v) => v < top + 0.1, (v) => v > top + 0.25)) {
    const b = argmax(y, seg.s, seg.e);
    if (c.t[seg.e] - c.t[seg.s] < 0.6) continue;
    // A squat keeps the hands above the hips (bar on the back or front, or a weight at the chest).
    if (c.wr[b] && c.hip[b] && c.wr[b]!.y > c.hip[b]!.y) continue;
    const thigh = avgAround(b, (k) => (c.hip[k] && c.knee[k] ? Math.atan2(c.hip[k]!.y - c.knee[k]!.y, Math.abs(c.hip[k]!.x - c.knee[k]!.x)) * RAD : NaN));
    const leanB = avgAround(b, (k) => lean(c, k));
    // Early ascent: the frame where the hips have risen 40% of the way back up.
    const riseTo = y[b] - 0.4 * (y[b] - y[seg.e]);
    let early = b;
    for (let k = b; k <= seg.e; k++) { if (y[k] <= riseTo) { early = k; break; } }
    const hipsFirst = lean(c, early) - leanB;
    const standing = median(range(seg.s - 3, seg.s).map((k) => heelRise(c, k)));
    const heelLift = heelRise(c, b) - standing;
    const balance = avgAround(b, (k) => (c.sh[k] && c.heel[k] && c.toe[k] ? ((c.sh[k]!.x - (c.heel[k]!.x + c.toe[k]!.x) / 2) * c.fwd) / c.leg : NaN));
    reps.push({
      rep: reps.length + 1, start: c.t[seg.s], bottom: c.t[b], end: c.t[seg.e],
      down: c.t[b] - c.t[seg.s], up: c.t[seg.e] - c.t[b],
      thigh, lean: leanB, hipsFirst, heelLift, balance,
    });
  }
  if (!reps.length) return { reps, cards: [] };

  const n = reps.length;
  const cards: FormCard[] = [];
  const watch: FormCard[] = [];
  const good: FormCard[] = [];
  const caveat = c.angled ? ' The camera is a little angled, so treat angles as rough.' : '';

  // Depth: hip joint level with the knee joint or lower counts as parallel (within the ~5° a 2D video allows).
  const short = reps.filter((r) => r.thigh < -4);
  const deg = (r: RepMetrics) => (r.thigh >= 0 ? `thigh ${Math.round(r.thigh)}° below parallel` : `thigh ${Math.round(-r.thigh)}° above parallel`);
  if (short.length) {
    const lateOnly = n >= 3 && short.every((r) => r.rep > n / 2);
    const worst = short.reduce((a, b) => (b.thigh < a.thigh ? b : a));
    watch.push({
      id: 'depth', tone: 'watch', tag: 'WATCH', area: 'DEPTH',
      head: lateOnly ? 'Depth slipped' : 'Depth came up short', hi: `on ${short.length} of ${n} rep${n > 1 ? 's' : ''}.`,
      evidence: [...short.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: deg(r) })),
        ...(lateOnly ? [{ b: 'Early reps hit depth,', t: 'so this is likely fatigue, not mobility.' }] : [])],
      tryLabel: 'CUE', tryText: (lateOnly
        ? 'Stop the set when depth starts to slip, or drop the weight about 5% to keep every rep honest.'
        : 'Sit down between your heels, not back. On warm-ups, pause one second at the bottom to learn where parallel is.') + caveat,
      at: { t: worst.bottom, rep: worst.rep },
    });
  } else if (seenOn(reps, 'thigh')) {
    const best = typical(reps, (r) => r.thigh);
    good.push({
      id: 'depth', tone: 'working', tag: 'WORKING', area: 'DEPTH',
      head: 'Depth is', hi: n > 1 ? `at or below parallel on all ${n} reps.` : 'at or below parallel.',
      evidence: reps.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: deg(r) })),
      tryLabel: 'KEEP IT', tryText: 'Keep this depth as the weight goes up. If it starts to slip, that rep is your stopping point.' + caveat,
      at: { t: best.bottom, rep: best.rep },
    });
  }

  // Torso: hips shooting up out of the hole, or the chest dropping more on later reps.
  const tipped = reps.filter((r) => r.hipsFirst >= 12);
  const drop = n >= 3 ? reps[n - 1].lean - reps[0].lean : 0;
  if (tipped.length) {
    const worst = tipped.reduce((a, b) => (b.hipsFirst > a.hipsFirst ? b : a));
    watch.push({
      id: 'torso', tone: 'watch', tag: 'WATCH', area: 'OUT OF THE HOLE',
      head: 'Hips rise first', hi: `on ${tipped.length} of ${n} rep${n > 1 ? 's' : ''}.`,
      evidence: tipped.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: `chest tipped ${Math.round(r.hipsFirst)}° forward as you stood up` })),
      tryLabel: 'CUE', tryText: 'Drive your upper back up into the bar as you stand. Chest and hips rise together.' + caveat,
      at: { t: worst.bottom + worst.up * 0.35, rep: worst.rep },
    });
  } else if (drop >= 10) {
    const last = reps[n - 1];
    watch.push({
      id: 'torso', tone: 'watch', tag: 'WATCH', area: 'CHEST',
      head: 'Chest drops', hi: 'on later reps.',
      evidence: [{ b: `Rep 1: ${Math.round(reps[0].lean)}° of lean`, t: 'at the bottom' }, { b: `Rep ${n}: ${Math.round(last.lean)}°`, t: `that's ${Math.round(drop)}° more` }],
      tryLabel: 'CUE', tryText: 'Brace before every rep, not just the first: big breath, tight upper back, then sit.' + caveat,
      at: { t: last.bottom, rep: last.rep },
    });
  } else if (seenOn(reps, 'hipsFirst')) {
    good.push({
      id: 'torso', tone: 'working', tag: 'WORKING', area: 'OUT OF THE HOLE',
      head: 'Chest and hips', hi: 'rise together.',
      evidence: [{ b: `Torso angle held within ${Math.max(1, Math.round(Math.max(...reps.map((r) => Math.abs(r.hipsFirst)))))}°`, t: 'out of the bottom on every rep' }],
      tryLabel: 'KEEP IT', tryText: 'That upper-back drive is what lets you add weight safely. Keep it.',
      at: (() => { const r = typical(reps, (x) => x.hipsFirst); return { t: r.bottom + r.up * 0.35, rep: r.rep }; })(),
    });
  }

  // Balance: shoulders (where the bar sits) over mid-foot at the bottom.
  const bal = median(reps.map((r) => r.balance));
  if (Math.abs(bal) >= 0.2) {
    const worst = reps.reduce((a, b) => (Math.abs(b.balance) > Math.abs(a.balance) ? b : a));
    watch.push({
      id: 'balance', tone: 'watch', tag: 'WATCH', area: 'BALANCE',
      head: 'Weight shifts', hi: bal > 0 ? 'toward your toes.' : 'back onto your heels.',
      evidence: [{ b: 'At the bottom,', t: `your shoulders sit ${Math.round(Math.abs(bal) * 100)}% of a leg length ${bal > 0 ? 'ahead of' : 'behind'} mid-foot` }],
      tryLabel: 'CUE', tryText: bal > 0
        ? 'Keep the bar over mid-foot: grip the floor with your whole foot and let your hips travel back a little more.'
        : 'Keep the bar over mid-foot: let your knees travel forward over your toes instead of sitting back.',
      at: { t: worst.bottom, rep: worst.rep },
    });
  }

  // Heels: only judged when the feet are clearly visible.
  const lifted = reps.filter((r) => r.heelLift >= 0.04);
  const heelSeen = reps.filter((r) => Number.isFinite(r.heelLift)).length;
  if (heelSeen >= Math.ceil(n / 2) && lifted.length >= Math.ceil(n / 2)) {
    watch.push({
      id: 'heels', tone: 'watch', tag: 'WATCH', area: 'HEELS',
      head: 'Heels lift', hi: `at the bottom on ${lifted.length} of ${n} reps.`,
      evidence: [{ b: 'Your heel rises off the floor', t: 'as you reach depth' }],
      tryLabel: 'TRY THIS', tryText: 'Try a slightly wider stance with toes turned out, or a small heel lift (lifting shoes or plates). Keep pressure through the whole foot.',
      at: { t: lifted[0].bottom, rep: lifted[0].rep },
    });
  }

  addGrind(reps, watch);
  cards.push(...watch, ...good);
  return { reps, cards };
}

// ---------- deadlift ----------

function deadlift(c: Ctx): { reps: RepMetrics[]; cards: FormCard[] } {
  const y = c.wr.map((p) => (p ? p.y / c.leg : NaN));
  const floor = percentile(y, 95), top = percentile(y, 5), travel = floor - top;
  const reps: RepMetrics[] = [];
  if (!(travel > 0.3)) return { reps, cards: [] };

  // A rep is one pull: bar from the floor to lockout.
  for (const seg of pulls(y, c.t, (v) => v > floor - 0.15 * travel, (v) => v < top + 0.15 * travel)) {
    const s = seg.s, e = seg.e;
    // A deadlift starts with the hands below the hips (a squat keeps them up at the shoulders).
    if (!(c.wr[s] && c.hip[s] && c.wr[s]!.y > c.hip[s]!.y)) continue;
    // Lockout: the most upright torso while the bar is up (the furthest the lifter got toward standing tall).
    const upright = c.t.map((_, i) => (c.sh[i] && c.hip[i] ? Math.atan2((c.hip[i]!.x - c.sh[i]!.x) * c.fwd, c.hip[i]!.y - c.sh[i]!.y) : NaN));
    const k = firstNearMax(upright, seg.h, e, 2 / RAD); // the moment the lifter first gets there (within 2°)
    if (c.t[k] - c.t[s] < 0.3) continue;
    // Early pull: until the bar has covered half its rise (about knee height). In a good pull the back
    // angle holds or opens here; when the hips shoot up first, the chest tips further forward.
    const early = firstFrom(s, k, (i) => y[i] <= y[s] - 0.5 * (y[s] - y[k])) ?? s;
    // Setup: lowest hip position while the bar is still on the floor before this pull.
    let a = s;
    while (a > 0 && Number.isFinite(y[a - 1]) && y[a - 1] > floor - 0.15 * travel && c.t[s] - c.t[a - 1] < 3) a--;
    const hy = c.hip.map((p) => (p ? p.y : NaN));
    const setup = argmax(hy, a, s);
    const startLean = avgAround(setup, (i) => lean(c, i));
    const hipsFirst = Math.max(0, ...range(setup, early + 1).map((i) => lean(c, i) - startLean).filter(Number.isFinite));
    // Bar path: how far the hands move forward of where they started. Feet stay planted in a deadlift and
    // plates often hide them in a side view, so the bar is measured against its own starting position.
    const offset = (i: number) => (c.wr[i] ? (c.wr[i]!.x * c.fwd) / c.leg : NaN);
    const start0 = avgAround(setup, offset);
    const drift = Math.max(...range(setup, k + 1).map((i) => offset(i) - start0).filter(Number.isFinite), -Infinity);
    const hipAngle = avgAround(k, (i) => angle(c.sh[i], c.hip[i], c.knee[i]));
    const kneeAngle = avgAround(k, (i) => angle(c.hip[i], c.knee[i], c.ank[i]));
    const backLean = avgAround(k, (i) => (c.sh[i] && c.hip[i] ? Math.atan2((c.hip[i]!.x - c.sh[i]!.x) * c.fwd, c.hip[i]!.y - c.sh[i]!.y) * RAD : NaN));
    reps.push({
      rep: reps.length + 1, start: c.t[s], bottom: c.t[s], end: c.t[e],
      down: c.t[e] - c.t[k], up: c.t[k] - c.t[s], lockout: c.t[k],
      hipsFirst, drift: Number.isFinite(drift) ? drift : NaN, hipAngle, kneeAngle, backLean,
    });
  }
  if (!reps.length) return { reps, cards: [] };

  const n = reps.length;
  const watch: FormCard[] = [];
  const good: FormCard[] = [];
  const caveat = c.angled ? ' The camera is a little angled, so treat angles as rough.' : '';
  const of = (k: number) => `on ${k} of ${n} rep${n > 1 ? 's' : ''}.`;

  const early = reps.filter((r) => r.hipsFirst >= 10);
  if (early.length) {
    const worst = early.reduce((a, b) => (b.hipsFirst > a.hipsFirst ? b : a));
    watch.push({
      id: 'hips', tone: 'watch', tag: 'WATCH', area: 'OFF THE FLOOR',
      head: 'Hips rise before the bar', hi: of(early.length),
      evidence: early.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: `chest tipped ${Math.round(r.hipsFirst)}° forward before the bar reached your knees` })),
      tryLabel: 'CUE', tryText: 'Push the floor away with your legs. Hips and chest rise together until the bar passes your knees.' + caveat,
      at: { t: worst.start + worst.up * 0.25, rep: worst.rep },
    });
  } else if (seenOn(reps, 'hipsFirst')) {
    good.push({
      id: 'hips', tone: 'working', tag: 'WORKING', area: 'OFF THE FLOOR',
      head: 'Hips and chest', hi: 'rise together.',
      evidence: [{ b: 'Your torso angle held steady', t: 'until the bar passed your knees, on every rep' }],
      tryLabel: 'KEEP IT', tryText: 'That leg drive off the floor is the strongest way to pull. Keep it as the weight climbs.',
      at: (() => { const r = typical(reps, (x) => x.hipsFirst); return { t: r.start + r.up * 0.25, rep: r.rep }; })(),
    });
  }

  const away = reps.filter((r) => r.drift >= 0.12);
  if (away.length) {
    const worst = away.reduce((a, b) => (b.drift > a.drift ? b : a));
    watch.push({
      id: 'bar', tone: 'watch', tag: 'WATCH', area: 'BAR PATH',
      head: 'The bar drifts', hi: `away from your legs ${of(away.length)}`,
      evidence: away.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: `the bar swung out ${Math.round(r.drift * 100)}% of a leg length from where it started` })),
      tryLabel: 'CUE', tryText: 'Keep the bar dragging up your shins and thighs. Lats tight, as if you were bending the bar around your legs.',
      at: { t: worst.start + worst.up * 0.5, rep: worst.rep },
    });
  } else if (seenOn(reps, 'drift')) {
    good.push({
      id: 'bar', tone: 'working', tag: 'WORKING', area: 'BAR PATH',
      head: 'The bar stays', hi: 'close all the way up.',
      evidence: [{ b: 'The bar travelled straight up', t: 'from the floor to lockout, without swinging out' }],
      tryLabel: 'KEEP IT', tryText: 'A close bar is a short lever. This is why the pull looks efficient.',
      at: (() => { const r = typical(reps, (x) => x.drift); return { t: r.start + r.up * 0.5, rep: r.rep }; })(),
    });
  }

  // Hips still bent forward, or knees still bent. (Leaning back past straight also shrinks the hip angle, so it's checked separately.)
  // Real side-view footage of a fully straight lifter reads about 163–168°, so the line is set at 155°.
  const soft = reps.filter((r) => r.kneeAngle < 155 || (r.hipAngle < 155 && r.backLean < 5));
  const leanBack = reps.filter((r) => r.backLean >= 12);
  if (soft.length) {
    const worst = soft.reduce((a, b) => (Math.min(b.hipAngle, b.kneeAngle) < Math.min(a.hipAngle, a.kneeAngle) ? b : a));
    watch.push({
      id: 'lockout', tone: 'watch', tag: 'WATCH', area: 'LOCKOUT',
      head: 'Lockout', hi: `isn't finished ${of(soft.length)}`,
      evidence: soft.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: `hips open to ${Math.round(r.hipAngle)}°, knees to ${Math.round(r.kneeAngle)}° (straight is about 175°)` })),
      tryLabel: 'CUE', tryText: 'Finish every rep standing tall: squeeze your glutes until hips and knees are straight.',
      at: { t: worst.lockout, rep: worst.rep },
    });
  } else if (leanBack.length) {
    const worst = leanBack.reduce((a, b) => (b.backLean > a.backLean ? b : a));
    watch.push({
      id: 'lockout', tone: 'watch', tag: 'WATCH', area: 'LOCKOUT',
      head: 'You lean back', hi: `at the top ${of(leanBack.length)}`,
      evidence: leanBack.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: `shoulders ${Math.round(r.backLean)}° behind your hips` })),
      tryLabel: 'CUE', tryText: 'Stand tall and stop there. Squeeze your glutes and keep your ribs down instead of leaning back.',
      at: { t: worst.lockout, rep: worst.rep },
    });
  } else if (seenOn(reps, 'hipAngle') && seenOn(reps, 'kneeAngle')) {
    good.push({
      id: 'lockout', tone: 'working', tag: 'WORKING', area: 'LOCKOUT',
      head: 'Lockout is', hi: 'clean and tall.',
      evidence: [{ b: 'Hips and knees straightened fully', t: 'without leaning back' }],
      tryLabel: 'KEEP IT', tryText: 'Finish every rep like this, including the last one.',
      at: (() => { const r = typical(reps, (x) => x.hipAngle); return { t: r.lockout, rep: r.rep }; })(),
    });
  }

  addGrind(reps, watch);
  return { reps, cards: [...watch, ...good] };
}

// ---------- front, back and three-quarter views ----------
// Only up-and-down positions are trusted here, plus side-to-side positions when the camera is straight on.
// Depth, hips rising first and bar speed work from any of these views; knees, side-to-side balance and an
// uneven bar need the camera straight in front or behind.

interface FCtx {
  t: number[]; leg: number; straight: boolean;
  /** +1 when the lifter's left side appears on the right of the picture */
  leftDir: number;
  lSh: Series; rSh: Series; lHip: Series; rHip: Series; lKnee: Series; rKnee: Series; lAnk: Series; rAnk: Series; lWr: Series; rWr: Series;
  sh: Series; hip: Series; knee: Series; ank: Series; wr: Series;
}

function frontal(frames: PoseTrack['frames'], W: number, H: number, lift: Lift, view: View): { reps: RepMetrics[]; cards: FormCard[]; problem?: string } {
  const series = (i: number): Series => smooth(fillGaps(frames.map((f) => {
    const p = f.pts?.[i];
    return p && p.v >= MIN_VIS ? { x: p.x * W, y: p.y * H } : null;
  }), 6));
  const mid = (a: Series, b: Series): Series => a.map((p, k) => (p && b[k] ? { x: (p.x + b[k]!.x) / 2, y: (p.y + b[k]!.y) / 2 } : null));
  const lSh = series(P.lShoulder), rSh = series(P.rShoulder), lHip = series(P.lHip), rHip = series(P.rHip);
  const lKnee = series(P.lKnee), rKnee = series(P.rKnee), lAnk = series(P.lAnkle), rAnk = series(P.rAnkle);
  const lWr = series(P.lWrist), rWr = series(P.rWrist);
  const sh = mid(lSh, rSh), hip = mid(lHip, rHip), knee = mid(lKnee, rKnee), ank = mid(lAnk, rAnk), wr = mid(lWr, rWr);
  const t = frames.map((f) => f.t);
  const seen = frames.filter((_, k) => sh[k] && hip[k] && knee[k] && ank[k]).length / frames.length;
  if (seen < 0.6) return { reps: [], cards: [], problem: 'Part of your body is out of frame or hidden for most of this video.' };
  // Leg length from standing frames (legs look shorter from the front when bent).
  const legs = frames.map((_, k) => (lHip[k] && lKnee[k] && lAnk[k] && rHip[k] && rKnee[k] && rAnk[k]
    ? (dist(lHip[k]!, lKnee[k]!) + dist(lKnee[k]!, lAnk[k]!) + dist(rHip[k]!, rKnee[k]!) + dist(rKnee[k]!, rAnk[k]!)) / 2 : NaN));
  const leg = percentile(legs, 80);
  if (!(leg > 0)) return { reps: [], cards: [], problem: "ROVYM couldn't measure your legs in this video." };
  const leftDir = Math.sign(median(frames.map((_, k) => (lAnk[k] && rAnk[k] ? lAnk[k]!.x - rAnk[k]!.x : NaN)))) || 1;
  const c: FCtx = { t, leg, straight: view !== 'three-quarter', leftDir, lSh, rSh, lHip, rHip, lKnee, rKnee, lAnk, rAnk, lWr, rWr, sh, hip, knee, ank, wr };
  return lift === 'squat' ? frontSquat(c, view) : frontDeadlift(c, view);
}

const viewNote = (view: View) => view === 'three-quarter'
  ? ' Filmed at an angle, so ROVYM only checks depth, hips and bar speed here.'
  : '';

/** Knee width compared with ankle width (1 = knees right over the ankles). */
const kneeRatio = (c: FCtx, k: number) => {
  const a = c.lKnee[k], b = c.rKnee[k], x = c.lAnk[k], y = c.rAnk[k];
  if (!a || !b || !x || !y) return NaN;
  const ank = Math.abs(x.x - y.x);
  return ank > 0.05 * c.leg ? Math.abs(a.x - b.x) / ank : NaN;
};

/** Hips left or right of the feet, as a share of stance width; + toward the lifter's left. */
const hipShift = (c: FCtx, k: number) => {
  const h = c.hip[k], a = c.ank[k], x = c.lAnk[k], y = c.rAnk[k];
  if (!h || !a || !x || !y) return NaN;
  const stance = Math.abs(x.x - y.x);
  return stance > 0.05 * c.leg ? ((h.x - a.x) / stance) * c.leftDir : NaN;
};

function frontSquat(c: FCtx, view: View): { reps: RepMetrics[]; cards: FormCard[] } {
  const y = c.hip.map((p) => (p ? p.y / c.leg : NaN));
  const top = percentile(y, 5);
  const reps: RepMetrics[] = [];
  for (const seg of cycles(y, (v) => v < top + 0.1, (v) => v > top + 0.25)) {
    const b = argmax(y, seg.s, seg.e);
    if (c.t[seg.e] - c.t[seg.s] < 0.6) continue;
    if (c.wr[b] && c.hip[b] && c.wr[b]!.y > c.hip[b]!.y) continue; // hands stay up in a squat
    // Depth: hip joints level with the knee joints or lower. Positive = below.
    // Each side's hip against its own knee; whichever sides are visible (one knee is often hidden at the bottom).
    const depth = avgAround(b, (k) => {
      const d = [[c.lHip[k], c.lKnee[k]], [c.rHip[k], c.rKnee[k]]].filter(([h, kn]) => h && kn).map(([h, kn]) => (h!.y - kn!.y) / c.leg);
      return d.length ? d.reduce((x, y2) => x + y2, 0) / d.length : NaN;
    });
    // Hips rising first: on the way up, the shoulders rise less than the hips.
    const riseTo = y[b] - 0.4 * (y[b] - y[seg.e]);
    const early = firstFrom(b, seg.e, (k) => y[k] <= riseTo) ?? b;
    const hipRise = (y[b] - y[early]) * c.leg;
    const shRise = c.sh[b] && c.sh[early] ? c.sh[b]!.y - c.sh[early]!.y : NaN;
    const together = hipRise > 0 ? shRise / hipRise : NaN;
    // Knees: narrowest point from the bottom through the way up, against standing.
    const base = median(range(seg.s - 4, seg.s + 1).map((k) => kneeRatio(c, k)));
    const bottomOn = Math.max(seg.s, b - Math.round((b - seg.s) * 0.3));
    const minRatio = Math.min(...range(bottomOn, seg.e + 1).map((k) => kneeRatio(c, k)).filter(Number.isFinite), Infinity);
    const shift = avgAround(b, (k) => hipShift(c, k));
    reps.push({
      rep: reps.length + 1, start: c.t[seg.s], bottom: c.t[b], end: c.t[seg.e],
      down: c.t[b] - c.t[seg.s], up: c.t[seg.e] - c.t[b],
      depth, together, kneeIn: Number.isFinite(base) && Number.isFinite(minRatio) ? 1 - minRatio / base : NaN, shift,
    });
  }
  if (!reps.length) return { reps, cards: [] };
  const n = reps.length, note = viewNote(view);
  const watch: FormCard[] = [], good: FormCard[] = [];
  const of = (k: number) => `on ${k} of ${n} rep${n > 1 ? 's' : ''}.`;

  const short = reps.filter((r) => r.depth < -0.035);
  const level = (r: RepMetrics) => (r.depth >= 0.02 ? 'hips below your knees' : r.depth >= -0.035 ? 'hips about level with your knees' : 'hips stayed above your knees');
  const measured = reps.filter((r) => Number.isFinite(r.depth));
  if (measured.length < Math.ceil(n / 2)) {
    // Not enough reps where hips and knees were both visible at the bottom: say nothing about depth.
  } else if (short.length) {
    const worst = short.reduce((a, b) => (b.depth < a.depth ? b : a));
    watch.push({
      id: 'depth', tone: 'watch', tag: 'WATCH', area: 'DEPTH', head: 'Depth came up short', hi: of(short.length),
      evidence: short.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: level(r) })),
      tryLabel: 'CUE', tryText: 'Sit down between your heels until your hips are level with your knees. A side view measures depth best.' + note,
      at: { t: worst.bottom, rep: worst.rep },
    });
  } else {
    const r = typical(reps, (x) => x.depth);
    good.push({
      id: 'depth', tone: 'working', tag: 'WORKING', area: 'DEPTH', head: 'Depth is',
      hi: measured.length === n ? (n > 1 ? `at or below parallel on all ${n} reps.` : 'at or below parallel.') : `at or below parallel on the ${measured.length} reps ROVYM could see clearly.`,
      evidence: measured.slice(0, 3).map((x) => ({ b: `Rep ${x.rep}:`, t: level(x) })),
      tryLabel: 'KEEP IT', tryText: 'Keep this depth as the weight goes up.' + note,
      at: { t: r.bottom, rep: r.rep },
    });
  }

  addTogether(reps, watch, good, 'squat', note);

  if (c.straight) {
    const caved = reps.filter((r) => r.kneeIn >= 0.15);
    if (caved.length) {
      const worst = caved.reduce((a, b) => (b.kneeIn > a.kneeIn ? b : a));
      watch.push({
        id: 'knees', tone: 'watch', tag: 'WATCH', area: 'KNEES', head: 'Knees cave in', hi: of(caved.length),
        evidence: caved.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: `knees came ${Math.round(r.kneeIn * 100)}% closer together than when standing` })),
        tryLabel: 'CUE', tryText: 'Push your knees out over your toes the whole way up, as if spreading the floor apart with your feet.',
        at: { t: worst.bottom + worst.up * 0.3, rep: worst.rep },
      });
    } else if (seenOn(reps, 'kneeIn')) {
      const r = typical(reps, (x) => x.kneeIn);
      good.push({
        id: 'knees', tone: 'working', tag: 'WORKING', area: 'KNEES', head: 'Knees track', hi: 'over your toes.',
        evidence: [{ b: 'No inward cave', t: 'at the bottom or on the way up' }],
        tryLabel: 'KEEP IT', tryText: 'Knees out over the toes keeps the load on your hips and thighs. Keep it as the weight climbs.',
        at: { t: r.bottom + r.up * 0.3, rep: r.rep },
      });
    }
    addShift(reps, watch, good, 'at the bottom');
  }

  addGrind(reps, watch);
  return { reps, cards: [...watch, ...good] };
}

function frontDeadlift(c: FCtx, view: View): { reps: RepMetrics[]; cards: FormCard[] } {
  const y = c.wr.map((p) => (p ? p.y / c.leg : NaN));
  const floor = percentile(y, 95), top = percentile(y, 5), travel = floor - top;
  const reps: RepMetrics[] = [];
  if (!(travel > 0.3)) return { reps, cards: [] };
  for (const seg of pulls(y, c.t, (v) => v > floor - 0.15 * travel, (v) => v < top + 0.15 * travel)) {
    const s = seg.s, e = seg.e;
    if (!(c.wr[s] && c.hip[s] && c.wr[s]!.y > c.hip[s]!.y)) continue; // a deadlift starts with the hands below the hips
    const hy = c.hip.map((p) => (p ? p.y : NaN));
    let a = s;
    while (a > 0 && Number.isFinite(y[a - 1]) && y[a - 1] > floor - 0.15 * travel && c.t[s] - c.t[a - 1] < 3) a--;
    const setup = argmax(hy, a, s);
    // Top: standing tall, i.e. the shoulders first reach their highest (hips stop rising once the legs are straight).
    const k = firstNearMax(c.sh.map((p) => (p ? -p.y : NaN)), seg.h, e, 0.02 * c.leg);
    if (c.t[k] - c.t[s] < 0.3) continue;
    // Hips rising first: once the hips are a quarter of the way up, the shoulders should have risen about as much.
    const hipTotal = c.hip[setup] && c.hip[k] ? c.hip[setup]!.y - c.hip[k]!.y : NaN;
    const early = firstFrom(setup, k, (i) => !!c.hip[i] && c.hip[setup]!.y - c.hip[i]!.y >= 0.25 * hipTotal) ?? s;
    const hipRise = c.hip[setup] && c.hip[early] ? c.hip[setup]!.y - c.hip[early]!.y : NaN;
    const shRise = c.sh[setup] && c.sh[early] ? c.sh[setup]!.y - c.sh[early]!.y : NaN;
    const together = hipRise > 0.02 * c.leg ? shRise / hipRise : NaN;
    const base = avgAround(setup, (i) => kneeRatio(c, i));
    const minRatio = Math.min(...range(s, k + 1).map((i) => kneeRatio(c, i)).filter(Number.isFinite), Infinity);
    const tilts = range(s, k + 1).map((i) => (c.lWr[i] && c.rWr[i] ? (c.lWr[i]!.y - c.rWr[i]!.y) / c.leg : NaN)).filter(Number.isFinite);
    const tilt = tilts.length ? tilts.reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 0) : NaN;
    const shifts = range(s, k + 1).map((i) => hipShift(c, i)).filter(Number.isFinite);
    const shift = shifts.length ? shifts.reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 0) : NaN;
    reps.push({
      rep: reps.length + 1, start: c.t[s], bottom: c.t[s], end: c.t[e], lockout: c.t[k],
      down: c.t[e] - c.t[k], up: c.t[k] - c.t[s],
      together, kneeIn: Number.isFinite(base) && Number.isFinite(minRatio) ? 1 - minRatio / base : NaN, tilt, shift,
    });
  }
  if (!reps.length) return { reps, cards: [] };
  const n = reps.length, note = viewNote(view);
  const watch: FormCard[] = [], good: FormCard[] = [];
  const of = (k: number) => `on ${k} of ${n} rep${n > 1 ? 's' : ''}.`;

  addTogether(reps, watch, good, 'deadlift', note);

  if (c.straight) {
    // Lower hand: + means the lifter's left hand is lower (further down the picture).
    const uneven = reps.filter((r) => Math.abs(r.tilt) >= 0.06);
    if (uneven.length) {
      const worst = uneven.reduce((a, b) => (Math.abs(b.tilt) > Math.abs(a.tilt) ? b : a));
      const lowSide = worst.tilt > 0 ? 'left' : 'right';
      watch.push({
        id: 'bar-level', tone: 'watch', tag: 'WATCH', area: 'BAR', head: 'The bar tilts', hi: of(uneven.length),
        evidence: [{ b: `Rep ${worst.rep}:`, t: `your ${lowSide} hand was ${Math.round(Math.abs(worst.tilt) * 100)}% of a leg length lower` }],
        tryLabel: 'CUE', tryText: 'Check your grip is centred on the bar (use the knurl marks), then pull evenly with both arms long.',
        at: { t: worst.start + worst.up * 0.5, rep: worst.rep },
      });
    } else if (seenOn(reps, 'tilt')) {
      good.push({
        id: 'bar-level', tone: 'working', tag: 'WORKING', area: 'BAR', head: 'The bar stays', hi: 'level.',
        evidence: [{ b: 'Both hands rose together', t: 'from the floor to the top' }],
        tryLabel: 'KEEP IT', tryText: 'An even grip and an even pull. Keep it.',
        at: { t: reps[0].start + reps[0].up * 0.5, rep: 1 },
      });
    }
    const caved = reps.filter((r) => r.kneeIn >= 0.15);
    if (caved.length) {
      const worst = caved.reduce((a, b) => (b.kneeIn > a.kneeIn ? b : a));
      watch.push({
        id: 'knees', tone: 'watch', tag: 'WATCH', area: 'KNEES', head: 'Knees cave in', hi: of(caved.length),
        evidence: [{ b: `Rep ${worst.rep}:`, t: `knees came ${Math.round(worst.kneeIn * 100)}% closer together off the floor` }],
        tryLabel: 'CUE', tryText: 'Push your knees out against your arms as the bar leaves the floor.',
        at: { t: worst.start + worst.up * 0.3, rep: worst.rep },
      });
    }
    addShift(reps, watch, good, 'during the pull');
  }

  addGrind(reps, watch);
  return { reps, cards: [...watch, ...good] };
}

/** Hips rising first, from up-and-down movement only (works from any view). */
function addTogether(reps: RepMetrics[], watch: FormCard[], good: FormCard[], lift: Lift, note: string) {
  const n = reps.length;
  const first = reps.filter((r) => r.together < 0.6);
  if (first.length) {
    const worst = first.reduce((a, b) => (b.together < a.together ? b : a));
    watch.push({
      id: 'hips', tone: 'watch', tag: 'WATCH', area: lift === 'squat' ? 'OUT OF THE HOLE' : 'OFF THE FLOOR',
      head: lift === 'squat' ? 'Hips rise first' : 'Hips rise before the bar', hi: `on ${first.length} of ${n} rep${n > 1 ? 's' : ''}.`,
      evidence: first.slice(0, 3).map((r) => ({ b: `Rep ${r.rep}:`, t: `your shoulders rose ${Math.round(Math.max(0, r.together) * 100)}% as much as your hips at first` })),
      tryLabel: 'CUE', tryText: (lift === 'squat'
        ? 'Drive your upper back up into the bar as you stand. Chest and hips rise together.'
        : 'Push the floor away with your legs. Hips and chest rise together until the bar passes your knees.') + note,
      at: { t: lift === 'squat' ? worst.bottom + worst.up * 0.3 : worst.start + worst.up * 0.25, rep: worst.rep },
    });
  } else if (seenOn(reps, 'together')) {
    const r = typical(reps, (x) => x.together);
    good.push({
      id: 'hips', tone: 'working', tag: 'WORKING', area: lift === 'squat' ? 'OUT OF THE HOLE' : 'OFF THE FLOOR',
      head: 'Chest and hips', hi: 'rise together.',
      evidence: [{ b: 'Your shoulders kept pace with your hips', t: lift === 'squat' ? 'out of the bottom' : 'off the floor' }],
      tryLabel: 'KEEP IT', tryText: 'That even drive is what lets you add weight safely.' + note,
      at: { t: lift === 'squat' ? r.bottom + r.up * 0.3 : r.start + r.up * 0.25, rep: r.rep },
    });
  }
}

/** Hips drifting toward one side (front or back view). */
function addShift(reps: RepMetrics[], watch: FormCard[], good: FormCard[], when: string) {
  const n = reps.length;
  const shifted = reps.filter((r) => Math.abs(r.shift) >= 0.15);
  if (shifted.length) {
    const avg = median(shifted.map((r) => r.shift));
    const worst = shifted.reduce((a, b) => (Math.abs(b.shift) > Math.abs(a.shift) ? b : a));
    watch.push({
      id: 'shift', tone: 'watch', tag: 'WATCH', area: 'SIDE TO SIDE', head: 'Your hips shift', hi: `toward your ${avg > 0 ? 'left' : 'right'} side.`,
      evidence: [{ b: `On ${shifted.length} of ${n} rep${n > 1 ? 's' : ''},`, t: `${when}, by up to ${Math.round(Math.abs(worst.shift) * 100)}% of your stance width` }],
      tryLabel: 'CUE', tryText: 'Keep even pressure through both feet. If it keeps happening, add some single-leg work at a light weight.',
      at: { t: worst.bottom + (worst.up || 0) * 0.2, rep: worst.rep },
    });
  } else if (seenOn(reps, 'shift')) {
    const r = typical(reps, (x) => Math.abs(x.shift));
    good.push({
      id: 'shift', tone: 'working', tag: 'WORKING', area: 'SIDE TO SIDE', head: 'You stay', hi: 'centred.',
      evidence: [{ b: 'Your hips stayed over the middle', t: 'of your stance on every rep' }],
      tryLabel: 'KEEP IT', tryText: 'Even pressure through both feet. Keep it.',
      at: { t: r.bottom, rep: r.rep },
    });
  }
}

// ---------- shared ----------

function addGrind(reps: RepMetrics[], watch: FormCard[]) {
  const n = reps.length;
  if (n < 3) return;
  const base = (reps[0].up + reps[1].up) / 2;
  const last = reps[n - 1];
  if (base > 0 && last.up >= base * 1.5) {
    const pct = Math.round((last.up / base - 1) * 100);
    watch.push({
      id: 'speed', tone: 'info', tag: 'NOTE', area: 'BAR SPEED',
      head: 'Your last rep', hi: `slowed ${pct}%.`,
      evidence: [{ b: `Reps 1–2: ${base.toFixed(1)} s`, t: 'to stand up' }, { b: `Rep ${n}: ${last.up.toFixed(1)} s`, t: '' }],
      tryLabel: 'READ IT', tryText: "That's close to your limit. Fine for a top set; stop there if form slipped on that rep.",
      at: { t: last.end - last.up / 2, rep: last.rep },
    });
  }
}

/** True when a measurement was taken on at least half the reps (otherwise ROVYM says nothing about it). */
function seenOn(reps: RepMetrics[], key: string): boolean {
  return reps.filter((r) => Number.isFinite(r[key])).length >= Math.ceil(reps.length / 2);
}

/** The rep closest to the set's middle value: a fair example of what most reps looked like. */
function typical(reps: RepMetrics[], f: (r: RepMetrics) => number): RepMetrics {
  const vals = reps.map(f).filter(Number.isFinite);
  if (!vals.length) return reps[0];
  const mid = median(vals);
  return reps.reduce((a, b) => (Math.abs(f(b) - mid) < Math.abs(f(a) - mid) ? b : a));
}

/** Torso angle from vertical, in degrees. */
function lean(c: Ctx, k: number): number {
  const s = c.sh[k], h = c.hip[k];
  if (!s || !h) return NaN;
  return Math.atan2(Math.abs(s.x - h.x), h.y - s.y) * RAD;
}

function heelRise(c: Ctx, k: number): number {
  const h = c.heel[k], t = c.toe[k];
  return h && t ? (t.y - h.y) / c.leg : NaN;
}

/** Up → down → up cycles (squat). */
function cycles(y: number[], isUp: (v: number) => boolean, isDown: (v: number) => boolean) {
  const out: { s: number; e: number }[] = [];
  let lastUp = -1, wentDown = false;
  for (let k = 0; k < y.length; k++) {
    const v = y[k];
    if (!Number.isFinite(v)) continue;
    if (isUp(v)) {
      if (wentDown) out.push({ s: lastUp, e: k });
      lastUp = k;
      wentDown = false;
    } else if (isDown(v) && lastUp >= 0) {
      wentDown = true;
    }
  }
  return out;
}

/** Floor → top pulls (deadlift): last floor frame, first frame at the top, and the next floor frame. */
function pulls(y: number[], t: number[], isLow: (v: number) => boolean, isHigh: (v: number) => boolean) {
  const out: { s: number; h: number; e: number }[] = [];
  let lastLow = -1, k = 0;
  while (k < y.length) {
    const v = y[k];
    if (Number.isFinite(v) && isLow(v)) lastLow = k;
    if (Number.isFinite(v) && isHigh(v) && lastLow >= 0) {
      let j = k;
      while (j < y.length && !(Number.isFinite(y[j]) && isLow(y[j]))) j++;
      // A clip that ends before the bar comes down: only a rep if the top is clearly held. Otherwise it's
      // often the lifter letting go and standing up as the video ends.
      let seen = k;
      while (seen + 1 < y.length && Number.isFinite(y[seen + 1])) seen++;
      if (j < y.length || t[seen] - t[k] >= 0.6) out.push({ s: lastLow, h: k, e: Math.min(j, y.length - 1) });
      lastLow = -1;
      k = j;
      continue;
    }
    k++;
  }
  return out;
}

function fillGaps(s: Series, maxGap: number): Series {
  const out = s.slice();
  let k = 0;
  while (k < out.length) {
    if (out[k]) { k++; continue; }
    let j = k;
    while (j < out.length && !out[j]) j++;
    const a = out[k - 1], b = out[j];
    if (a && b && j - k <= maxGap) {
      for (let i = k; i < j; i++) {
        const f = (i - k + 1) / (j - k + 1);
        out[i] = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      }
    }
    k = j;
  }
  return out;
}

/** Light smoothing: average of up to 5 neighbouring frames. */
function smooth(s: Series): Series {
  return s.map((p, k) => {
    if (!p) return null;
    let x = 0, y = 0, n = 0;
    for (let i = k - 2; i <= k + 2; i++) { const q = s[i]; if (q) { x += q.x; y += q.y; n++; } }
    return { x: x / n, y: y / n };
  });
}

function angle(a: XY | null, b: XY | null, c: XY | null): number {
  if (!a || !b || !c) return NaN;
  const u = { x: a.x - b.x, y: a.y - b.y }, v = { x: c.x - b.x, y: c.y - b.y };
  const cos = (u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y));
  return Math.acos(Math.max(-1, Math.min(1, cos))) * RAD;
}

function avgAround(k: number, f: (i: number) => number): number {
  const v = [k - 1, k, k + 1].map(f).filter(Number.isFinite);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
}

function firstFrom(a: number, b: number, test: (i: number) => boolean): number | undefined {
  for (let i = a; i <= b; i++) if (test(i)) return i;
  return undefined;
}

/** First frame in a..b within tol of the stretch's maximum (a pause at the top doesn't move the moment). */
function firstNearMax(y: number[], a: number, b: number, tol: number): number {
  const best = argmax(y, a, b);
  for (let k = a; k <= best; k++) if (Number.isFinite(y[k]) && y[k] >= y[best] - tol) return k;
  return best;
}

function argmax(y: number[], a: number, b: number): number {
  let best = a;
  for (let k = a; k <= b; k++) if (Number.isFinite(y[k]) && !(y[k] <= y[best])) best = k;
  return best;
}

function range(a: number, b: number): number[] {
  const out: number[] = [];
  for (let k = Math.max(0, a); k < b; k++) out.push(k);
  return out;
}

function dist(a: XY, b: XY): number { return Math.hypot(a.x - b.x, a.y - b.y); }

function median(v: number[]): number {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function percentile(v: number[], p: number): number {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
}
