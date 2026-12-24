// Deterministic sample history in Hevy's API format.
// Used for demo mode and tests. Patterns built in on purpose:
//  - Squat: one day a week, slow gains, then two days a week from week 6 and fast gains
//  - Bench: one day a week, climbs, then flat for the last 5 weeks
//  - Deadlift: climbing, but the last three top sets drop to 1–2 reps
//  - PRs cluster after two rest days (Saturday sessions)
//  - Bodyweight, body fat and waist trend down
import type { HevyBodyMeasurement, HevyTemplate, HevyWorkout, HevyRoutine } from './types';

export const SAMPLE_TEMPLATES: HevyTemplate[] = [
  { id: 'D04AC939', title: 'Squat (Barbell)', type: 'weight_reps', primary_muscle_group: 'quadriceps', equipment: 'barbell' },
  { id: '79D0BB3A', title: 'Bench Press (Barbell)', type: 'weight_reps', primary_muscle_group: 'chest', equipment: 'barbell' },
  { id: 'C6272009', title: 'Deadlift (Barbell)', type: 'weight_reps', primary_muscle_group: 'hamstrings', equipment: 'barbell' },
  { id: '7B8D84E8', title: 'Overhead Press (Barbell)', type: 'weight_reps', primary_muscle_group: 'shoulders', equipment: 'barbell' },
  { id: '6A6C31A5', title: 'Lat Pulldown (Cable)', type: 'weight_reps', primary_muscle_group: 'lats', equipment: 'machine' },
];

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const round25 = (kg: number) => Math.round(kg / 2.5) * 2.5;
const lbToKg = (lb: number) => lb / 2.2046226218;
/** Weight (kg, plate-rounded) whose Epley estimate at `reps` is about `target`. */
const weightFor = (targetKg: number, reps: number) => round25(reps === 1 ? targetKg : targetKg / (1 + reps / 30));

/** The fixed block used by tests ends on Tuesday Dec 15, 2026; week 0 starts Wed Sep 23. */
export const SAMPLE_END = new Date('2026-12-15T18:00:00Z');
const WEEK = 7 * 86_400_000;

/** The latest Tuesday 18:00 UTC that has already passed, so the demo always looks current. Whole weeks keep every weekday the same. */
export function recentSampleEnd(now = new Date()): Date {
  return new Date(SAMPLE_END.getTime() + Math.floor((now.getTime() - SAMPLE_END.getTime()) / WEEK) * WEEK);
}

export function sampleHistory(end: Date = SAMPLE_END) {
  const r = rng(42);
  const workouts: HevyWorkout[] = [];
  const blockStart = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - 83)); // the Wednesday 12 weeks back
  let id = 1;

  const ex = (templateId: string, sets: [number, number][], warm = true) => {
    const t = SAMPLE_TEMPLATES.find((x) => x.id === templateId)!;
    const all = [
      ...(warm ? [{ type: 'warmup', weight_kg: round25(sets[0][0] * 0.5), reps: 8 }] : []),
      ...sets.map(([w, reps]) => ({ type: 'normal', weight_kg: w, reps })),
    ];
    return { title: t.title, exercise_template_id: templateId, sets: all.map((s, i) => ({ index: i, ...s })) };
  };

  const push = (date: Date, title: string, exercises: HevyWorkout['exercises']) => {
    const start = new Date(date.getTime() + 17 * 3600_000 + Math.floor(r() * 40) * 60_000);
    workouts.push({ id: `w${id++}`, title, start_time: start.toISOString(), end_time: new Date(start.getTime() + 60 * 60_000).toISOString(), exercises });
  };

  // Four weeks of lead-in history before the block, at block-start levels.
  for (let w = -4; w < 12; w++) {
    const wed = new Date(blockStart.getTime() + w * 7 * 86_400_000);
    const sat = new Date(wed.getTime() + 3 * 86_400_000);
    const mon = new Date(wed.getTime() + 5 * 86_400_000);
    const k = Math.max(0, w);

    // Squat target e1RM: 185 lb, +1.2 lb/wk for 6 weeks, then ~+10 lb/wk.
    const squatLb = k < 6 ? 185 + k * 1.3 : 192.8 + (k - 5) * 10.4;
    // Bench: 135 lb climbing to ~185 by week 6, then flat.
    const benchLb = k < 7 ? 135 + k * 7.8 : 185;
    // Deadlift: 225 lb to 315 lb, steadily.
    const deadLb = 225 + k * 8.2;
    const ohpLb = 85 + k * 2.6;
    const restBonus = 1.015; // Saturdays follow two rest days
    const tired = 0.975;     // Mon/Wed follow one rest day

    // Wednesday: bench (+ second squat day from week 6).
    const wedEx: HevyWorkout['exercises'] = [];
    if (k >= 6 && w >= 0) {
      const s = lbToKg(squatLb) * tired;
      wedEx.push(ex('D04AC939', [[weightFor(s, 5), 5], [weightFor(s, 5) - 10, 6], [weightFor(s, 5) - 10, 6]]));
    }
    if (k >= 7) {
      // Stalled: same 155 x 5, with occasional heavier misses.
      const miss = w === 9 || w === 10 || w === 11;
      wedEx.push(ex('79D0BB3A', miss && w !== 10 ? [[lbToKg(160) - 0.1, 3], [70, 5], [70, 5]] : [[70, 5], [70, 5], [65, 6]]));
    } else {
      const b = lbToKg(benchLb) * tired;
      wedEx.push(ex('79D0BB3A', [[weightFor(b, 5), 5], [weightFor(b, 5) - 5, 6], [weightFor(b, 5) - 5, 6]]));
    }
    wedEx.push(ex('6A6C31A5', [[50 + k, 10], [50 + k, 10], [50 + k, 9]], false));
    push(wed, k >= 6 ? 'DMV Iron · Lift 2 · Upper + Squat' : 'DMV Iron · Lift 2 · Upper', wedEx);

    // Saturday: squat (heavy) + deadlift.
    const sq = lbToKg(squatLb) * restBonus;
    const squatReps = k < 6 ? 3 : (k < 9 ? 5 : 6);
    const squatSets: [number, number][] = k < 6 && (k === 1 || k === 3 || k === 4 || w === -2)
      ? [[weightFor(sq, 3) + 5, 2], [weightFor(sq, 3) - 5, 3], [weightFor(sq, 3) - 5, 3]] // grinders / misses
      : [[weightFor(sq, squatReps), squatReps], [weightFor(sq, squatReps) - 5, squatReps], [weightFor(sq, squatReps) - 10, squatReps]];
    const dl = lbToKg(deadLb) * restBonus;
    const dlReps = w >= 9 ? [2, 2, 1][w - 9] : 5;
    const dlSets: [number, number][] = [[weightFor(dl, dlReps), dlReps], [weightFor(dl, 5) - 15, 5]];
    push(sat, 'DMV Iron · Lift 3 · Lower', [ex('D04AC939', squatSets), ex('C6272009', dlSets)]);

    // Monday: overhead press + pulldown (not in the last week, which ends Tuesday).
    if (w < 11) {
      const o = lbToKg(ohpLb) * tired;
      push(mon, 'DMV Iron · Lift 1 · Upper', [ex('7B8D84E8', [[weightFor(o, 6), 6], [weightFor(o, 6) - 2.5, 6]]), ex('6A6C31A5', [[52 + k, 10], [52 + k, 10]], false)]);
    }
  }

  // Last session of the block, on the Tuesday it ends.
  workouts.push({
    id: `w${id++}`, title: 'DMV Iron · Lift 4 · Upper', start_time: end.toISOString(), end_time: new Date(end.getTime() + 3_600_000).toISOString(),
    exercises: [ex('6A6C31A5', [[62, 10], [62, 10]], false)],
  });

  const measurements: HevyBodyMeasurement[] = [];
  for (let w = -4; w <= 12; w++) {
    const d = new Date(blockStart.getTime() + w * 7 * 86_400_000);
    const k = Math.max(0, Math.min(12, w));
    measurements.push({
      date: d.toISOString().slice(0, 10),
      weight_kg: Math.round((lbToKg(205) - k * lbToKg(7) / 12) * 10) / 10,
      fat_percent: Math.round((24 - k * 3 / 12) * 10) / 10,
      waist: Math.round((96.5 - k * 5 / 12) * 10) / 10,
    });
  }

  const routines: HevyRoutine[] = [
    { id: 'r1', title: 'DMV Iron · Lift 1 · Upper', exercises: [{ exercise_template_id: '7B8D84E8', title: 'Overhead Press (Barbell)' }] },
    { id: 'r2', title: 'DMV Iron · Lift 2 · Upper', exercises: [{ exercise_template_id: '79D0BB3A', title: 'Bench Press (Barbell)' }] },
    { id: 'r3', title: 'DMV Iron · Lift 3 · Lower', exercises: [{ exercise_template_id: 'D04AC939', title: 'Squat (Barbell)' }, { exercise_template_id: 'C6272009', title: 'Deadlift (Barbell)' }] },
  ];

  return { workouts, templates: SAMPLE_TEMPLATES, measurements, routines };
}
