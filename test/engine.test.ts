import { describe, expect, test } from 'vitest';
import { coach, defaultRange } from '../src/engine/analyze';
import { recentSampleEnd, SAMPLE_END, sampleHistory } from '../src/engine/sample';
import { e1rm, linearFit } from '../src/engine/stats';
import { roundLoad, shortName, fmtPartOfMonth } from '../src/engine/format';

const h = sampleHistory();
const textOf = (r: ReturnType<typeof coach>) =>
  r.cards.flatMap((c) => [c.head, c.hi, c.tryText, ...c.evidence.flatMap((e) => [e.b, e.t]), ...(c.items ?? []).map((i) => i.b + i.t)]).join(' | ');

describe('helpers', () => {
  test('Epley e1RM', () => {
    expect(e1rm(100, 1)).toBe(100);
    expect(e1rm(100, 5)).toBeCloseTo(116.67, 1);
    expect(e1rm(0, 5)).toBe(0);
  });
  test('linear fit', () => {
    const f = linearFit([0, 1, 2, 3], [1, 3, 5, 7]);
    expect(f.slope).toBeCloseTo(2);
    expect(f.r2).toBeCloseTo(1);
  });
  test('formatting', () => {
    expect(roundLoad(152.4, 'lbs')).toBe(150);
    expect(roundLoad(61.4, 'kg')).toBe(62.5);
    expect(shortName('Bench Press (Barbell)')).toBe('bench press');
    expect(fmtPartOfMonth(new Date('2027-04-25T00:00:00Z'))).toBe('late April');
  });
});

describe('coach on the sample history (lbs)', () => {
  const r = coach({ ...h, unit: 'lbs' });

  test('finds each built-in pattern, in priority order', () => {
    expect(r.cards.map((c) => c.tone)).toEqual(['working', 'stalled', 'watch', 'pattern', 'plan']);
  });
  test('working card credits the second squat day, with a marker and forecast', () => {
    const c = r.cards[0];
    expect(c.head).toBe('Two squat days a week is');
    expect(c.chart?.marker?.sub).toBe('second squat day added');
    expect(c.chart?.projection?.y).toBeGreaterThan(255);
    expect(c.evidence.some((e) => e.b.includes('bodyweight'))).toBe(true);
  });
  test('stall card offers a routine with a lighter load', () => {
    const c = r.cards[1];
    expect(c.area).toBe('BENCH PRESS (BARBELL)');
    expect(c.action?.routine.exercises[0].exercise_template_id).toBe('79D0BB3A');
    const set = c.action!.routine.exercises[0].sets[0];
    expect(set.reps).toBe(8);
    expect(set.weight_kg).toBeGreaterThan(55);
    expect(set.weight_kg).toBeLessThan(65);
  });
  test('watch card flags the deadlift grinders', () => {
    expect(r.cards[2].area).toBe('DEADLIFT (BARBELL)');
    expect(r.cards[2].evidence[0].t).toContain('2, 2 and 1');
  });
  test('plan lists fixes before keep-doing', () => {
    const items = r.cards[4].items!;
    expect(items.map((i) => i.tone)).toEqual(['stalled', 'watch', 'working']);
  });
  test('share card data is ready', () => {
    expect(r.share?.verdictHi).toBe("what's working.");
    expect(r.share?.reasons.length).toBe(2);
    expect(r.share?.watch?.b).toContain('Bench press');
  });
  test('no broken numbers in any text', () => {
    expect(textOf(r)).not.toMatch(/NaN|undefined|Infinity|null/);
  });
});

test('a grinding lift is never praised as climbing steadily, whatever the range', () => {
  for (const weeks of [8, 10, 12, 26]) {
    const r = coach({ ...h, unit: 'lbs', range: defaultRange(h.workouts, weeks) });
    const deadlift = r.cards.filter((c) => c.area === 'DEADLIFT (BARBELL)');
    expect(deadlift.map((c) => c.tone)).toEqual(['watch']);
    expect(r.share).toBeTruthy();
    expect(textOf(r)).not.toMatch(/NaN|undefined|Infinity|null/);
  }
});

describe('demo dates', () => {
  const day = 86_400_000;
  test('the sample ends within the past week, on a Tuesday', () => {
    for (let d = 0; d < 400; d++) {
      const now = new Date(SAMPLE_END.getTime() + d * day + 3_600_000);
      const end = recentSampleEnd(now);
      const age = now.getTime() - end.getTime();
      expect(age).toBeGreaterThanOrEqual(0);
      expect(age).toBeLessThan(7 * day);
      expect(end.getUTCDay()).toBe(2);
    }
  });
  test('the verdicts stay the same whatever week it is', () => {
    const fixed = coach({ ...h, unit: 'lbs' });
    for (let w = 1; w <= 60; w++) {
      const r = coach({ ...sampleHistory(new Date(SAMPLE_END.getTime() + w * 7 * day)), unit: 'lbs' });
      expect(r.cards.map((c) => [c.tone, c.head, c.hi])).toEqual(fixed.cards.map((c) => [c.tone, c.head, c.hi]));
    }
  });
});

describe('coach in kg', () => {
  const r = coach({ ...h, unit: 'kg' });
  test('uses kg and plate-friendly rounding', () => {
    const t = textOf(r);
    expect(t).toMatch(/\d+(\.5)? kg/);
    expect(t).not.toMatch(/ lb\b/);
  });
});

describe('honesty guards', () => {
  test('too little data gives one honest card, no verdicts', () => {
    const r = coach({ ...h, workouts: h.workouts.slice(-5), unit: 'lbs' });
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0].tone).toBe('info');
  });
  test('empty history does not crash', () => {
    const r = coach({ workouts: [], unit: 'kg' });
    expect(r.cards[0].tone).toBe('info');
  });
  test('without body measurements, no bodyweight claims', () => {
    const r = coach({ ...h, measurements: [], unit: 'lbs' });
    expect(textOf(r)).not.toContain('bodyweight,');
  });
  test('a custom range is respected', () => {
    const full = defaultRange(h.workouts, 16);
    const r = coach({ ...h, unit: 'lbs', range: full });
    expect(r.meta.weeks).toBe(16);
  });
  test('warm-up sets are ignored', () => {
    const w = structuredClone(h.workouts);
    for (const wo of w) for (const ex of wo.exercises) for (const s of ex.sets) if (s.type === 'warmup') s.weight_kg = 999;
    const r = coach({ ...h, workouts: w, unit: 'lbs' });
    expect(r.cards[0].head).toBe('Two squat days a week is');
  });
});
