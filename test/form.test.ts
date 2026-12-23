import { describe, expect, test } from 'vitest';
import { analyzeForm } from '../src/form/analyze';
import { synthTrack, type SynthOptions } from '../src/form/synth';
import type { FormResult } from '../src/form/types';

const run = (o: SynthOptions) => analyzeForm(synthTrack(o), o.lift);
const card = (r: FormResult, id: string) => r.cards.find((c) => c.id === id);
const watchIds = (r: FormResult) => r.cards.filter((c) => c.tone === 'watch').map((c) => c.id).sort();

describe('squat', () => {
  test('a clean set gets no fixes and counts every rep', () => {
    const r = run({ lift: 'squat', reps: 5 });
    expect(r.ok).toBe(true);
    expect(r.reps).toHaveLength(5);
    expect(watchIds(r)).toEqual([]);
    expect(card(r, 'depth')?.hi).toBe('at or below parallel on all 5 reps.');
  });

  test('depth that slips on the last reps is called fatigue, with the reps named', () => {
    const r = run({ lift: 'squat', depth: (rep) => (rep >= 3 ? -14 : 6) });
    const d = card(r, 'depth')!;
    expect(d.tone).toBe('watch');
    expect(d.hi).toBe('on 2 of 5 reps.');
    expect(d.evidence.map((e) => e.b)).toEqual(['Rep 4:', 'Rep 5:', 'Early reps hit depth,']);
    expect(d.at?.rep).toBeGreaterThanOrEqual(4);
  });

  test('shallow on every rep is not blamed on fatigue', () => {
    const d = card(run({ lift: 'squat', depth: () => -15 }), 'depth')!;
    expect(d.head).toBe('Depth came up short');
    expect(d.evidence.some((e) => e.t.includes('fatigue'))).toBe(false);
  });

  test('hips shooting up out of the hole', () => {
    const r = run({ lift: 'squat', hipsFirst: 20 });
    expect(card(r, 'torso')?.head).toBe('Hips rise first');
  });

  test('chest dropping on later reps', () => {
    const r = run({ lift: 'squat', chestDropPerRep: 4 });
    expect(card(r, 'torso')?.head).toBe('Chest drops');
  });

  test('heels lifting and weight on the toes', () => {
    expect(watchIds(run({ lift: 'squat', heelLift: 0.03 }))).toEqual(['heels']);
    expect(card(run({ lift: 'squat', balance: 0.1 }), 'balance')?.hi).toBe('toward your toes.');
    expect(card(run({ lift: 'squat', balance: -0.1 }), 'balance')?.hi).toBe('back onto your heels.');
  });

  test('a grinding last rep is noted, not treated as a fault', () => {
    const s = card(run({ lift: 'squat', lastRepSlowdown: 2 }), 'speed')!;
    expect(s.tone).toBe('info');
    expect(s.hi).toMatch(/^slowed \d+%\.$/);
  });

  test('works whichever way the lifter faces', () => {
    const r = run({ lift: 'squat', facing: -1, hipsFirst: 20 });
    expect(r.side).toBe('right');
    expect(card(r, 'torso')?.head).toBe('Hips rise first');
  });
});

describe('deadlift', () => {
  test('a clean set gets no fixes', () => {
    const r = run({ lift: 'deadlift', reps: 5 });
    expect(r.reps).toHaveLength(5);
    expect(watchIds(r)).toEqual([]);
  });

  test.each([
    [{ hipsFirst: 18 }, 'hips', 'Hips rise before the bar'],
    [{ barDrift: 0.08 }, 'bar', 'The bar drifts'],
    [{ softLockout: 30 }, 'lockout', 'Lockout'],
    [{ leanBack: 20 }, 'lockout', 'You lean back'],
  ] as const)('%o is caught', (fault, id, head) => {
    const r = run({ lift: 'deadlift', ...fault });
    expect(watchIds(r)).toEqual([id]);
    expect(card(r, id)?.head).toBe(head);
  });

  test('works facing left', () => {
    const r = run({ lift: 'deadlift', facing: -1, barDrift: 0.08 });
    expect(r.reps).toHaveLength(5);
    expect(watchIds(r)).toEqual(['bar']);
  });
});

describe('real-world video quality', () => {
  test('shaky tracking, 15 fps and dropped frames still give the same verdicts', () => {
    const base = synthTrack({ lift: 'squat', depth: (rep) => (rep >= 3 ? -14 : 6), noise: 0.004, fps: 15, seed: 3 });
    // Drop every 7th frame and a short burst, as a real tracker does.
    base.frames.forEach((f, k) => { if (k % 7 === 0 || (k > 40 && k < 44)) f.pts = null; });
    const r = analyzeForm(base, 'squat');
    expect(r.ok).toBe(true);
    expect(r.reps).toHaveLength(5);
    expect(card(r, 'depth')?.hi).toBe('on 2 of 5 reps.');
  });

  test('clean sets stay clean under noise (no false alarms)', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(watchIds(run({ lift: 'squat', noise: 0.004, seed }))).toEqual([]);
      expect(watchIds(run({ lift: 'deadlift', noise: 0.004, seed }))).toEqual([]);
    }
  });

  test('a slightly angled side view still works, with a caveat', () => {
    const r = run({ lift: 'squat', yaw: 25 });
    expect(r.view).toBe('angled');
    expect(card(r, 'depth')?.tryText).toContain('a little angled');
  });
});

describe('refuses to guess', () => {
  test('too short', () => {
    const t = synthTrack({ lift: 'squat', reps: 1 });
    t.frames = t.frames.slice(0, 20);
    expect(analyzeForm(t, 'squat').problem).toContain('too short');
  });

  test('nobody in most frames', () => {
    const t = synthTrack({ lift: 'squat' });
    t.frames.forEach((f, k) => { if (k % 3) f.pts = null; });
    expect(analyzeForm(t, 'squat').problem).toContain("couldn't find you");
  });

  test('feet out of frame', () => {
    const t = synthTrack({ lift: 'squat' });
    for (const f of t.frames) for (const i of [27, 28, 29, 30, 31, 32]) f.pts![i].v = 0.05;
    expect(analyzeForm(t, 'squat').problem).toContain('out of frame');
  });

  test('the wrong lift is named instead of judged', () => {
    const a = analyzeForm(synthTrack({ lift: 'squat' }), 'deadlift');
    expect(a.ok).toBe(false);
    expect(a.problem).toBe('This looks like a squat, not a deadlift. Change the exercise to Squat.');
    const b = analyzeForm(synthTrack({ lift: 'deadlift' }), 'squat');
    expect(b.ok).toBe(false);
    expect(b.problem).toBe('This looks like a deadlift, not a squat. Change the exercise to Deadlift.');
  });

  test('standing still has no reps', () => {
    const t = synthTrack({ lift: 'squat', reps: 0 });
    expect(analyzeForm(t, 'squat').problem).toBe('No full squat reps found in this video.');
  });

  test('every number on a card comes from a measured rep', () => {
    for (const o of [{ lift: 'squat', hipsFirst: 20, depth: () => -10 }, { lift: 'deadlift', barDrift: 0.08 }] as SynthOptions[]) {
      const r = run(o);
      for (const c of r.cards) {
        for (const e of c.evidence) {
          const m = /Rep (\d+)/.exec(e.b);
          if (m) expect(Number(m[1])).toBeLessThanOrEqual(r.reps.length);
        }
        if (c.at) expect(c.at.t).toBeGreaterThan(0);
      }
    }
  });
});

describe('front, back and three-quarter views', () => {
  test.each(['front', 'back'] as const)('the %s view is recognised and a clean set gets no fixes', (view) => {
    for (const lift of ['squat', 'deadlift'] as const) {
      const r = run({ lift, view });
      expect(r.view).toBe(view);
      expect(r.reps).toHaveLength(5);
      expect(watchIds(r)).toEqual([]);
    }
  });

  test.each(['front', 'back'] as const)('squat faults seen from the %s', (view) => {
    expect(watchIds(run({ lift: 'squat', view, kneeCave: 0.06 }))).toEqual(['knees']);
    expect(watchIds(run({ lift: 'squat', view, depth: () => -15 }))).toEqual(['depth']);
    expect(watchIds(run({ lift: 'squat', view, hipsFirst: 25 }))).toEqual(['hips']);
    expect(card(run({ lift: 'squat', view, shift: 0.03 }), 'shift')?.hi).toBe('toward your left side.');
    expect(card(run({ lift: 'squat', view, shift: -0.03 }), 'shift')?.hi).toBe('toward your right side.');
  });

  test.each(['front', 'back'] as const)('deadlift faults seen from the %s', (view) => {
    expect(watchIds(run({ lift: 'deadlift', view, hipsFirst: 18 }))).toEqual(['hips']);
    expect(watchIds(run({ lift: 'deadlift', view, shift: 0.04 }))).toEqual(['shift']);
    const tilt = card(run({ lift: 'deadlift', view, barTilt: 0.04 }), 'bar-level')!;
    expect(tilt.tone).toBe('watch');
    expect(tilt.evidence[0].t).toContain('your left hand');
  });

  test('left and right are the lifter\'s own, whichever way they face the camera', () => {
    for (const view of ['front', 'back'] as const) for (const facing of [1, -1] as const) {
      expect(card(run({ lift: 'squat', view, facing, shift: 0.03 }), 'shift')?.hi).toBe('toward your left side.');
    }
  });

  test('a three-quarter view checks only depth, hips and speed, and says so', () => {
    const r = run({ lift: 'squat', yaw: 50, kneeCave: 0.06, shift: 0.03 });
    expect(r.view).toBe('three-quarter');
    expect(r.cards.map((c) => c.id).sort()).toEqual(['depth', 'hips']);
    expect(card(r, 'depth')?.tryText).toContain('only checks depth, hips and bar speed');
    expect(watchIds(run({ lift: 'squat', yaw: 50, depth: () => -15 }))).toEqual(['depth']);
  });

  test('clean front and back sets stay clean under shaky tracking', () => {
    for (const seed of [1, 2, 3, 4, 5]) for (const view of ['front', 'back'] as const) {
      expect(watchIds(run({ lift: 'squat', view, noise: 0.004, seed }))).toEqual([]);
      expect(watchIds(run({ lift: 'deadlift', view, noise: 0.004, seed }))).toEqual([]);
    }
  });

  test('never claims something it could not see', () => {
    // Knees hidden at the bottom of every rep: no depth card at all.
    const t = synthTrack({ lift: 'squat', view: 'front' });
    for (const f of t.frames) if (f.pts && f.pts[23].y > 0.5) { f.pts[25].v = 0.05; f.pts[26].v = 0.05; }
    const r = analyzeForm(t, 'squat');
    expect(card(r, 'depth')).toBeUndefined();
  });
});
