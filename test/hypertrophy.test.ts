import { describe, expect, test } from 'vitest';
import { coach } from '../src/engine/analyze';
import type { HevyWorkout } from '../src/engine/types';

// A dumbbell, 8-12 rep style history like a real user's: fixed-weight rows, a fly with one early jump,
// and a bench that climbs steadily. Weights in lb converted to kg.
const kg = (lb: number) => lb / 2.2046226218;
function history(): HevyWorkout[] {
  const out: HevyWorkout[] = [];
  const start = Date.UTC(2026, 8, 28);
  for (let w = 0; w < 12; w++) {
    for (const d of [0, 3]) {
      const t = new Date(start + (w * 7 + d) * 86_400_000 + 17 * 3600_000);
      const benchLb = 80 + Math.floor((w * 2 + d / 3) / 2) * 2.5 * 1; // slow, steady climb
      const flyLb = w < 3 ? 10 : w < 4 ? 25 : 25 + Math.min(5, w - 3);
      out.push({
        id: `w${w}-${d}`, title: 'Upper', start_time: t.toISOString(), end_time: new Date(t.getTime() + 3600_000).toISOString(),
        exercises: [
          { title: 'Dumbbell Row', exercise_template_id: 'ROW1', sets: [{ type: 'normal', weight_kg: kg(50), reps: 12 }, { type: 'normal', weight_kg: kg(50), reps: 12 }] },
          { title: 'Rear Delt Reverse Fly (Dumbbell)', exercise_template_id: 'FLY1', sets: [{ type: 'normal', weight_kg: kg(flyLb), reps: 12 }] },
          { title: 'Bench Press (Dumbbell)', exercise_template_id: 'BEN1', sets: [{ type: 'normal', weight_kg: kg(benchLb), reps: 10 }] },
        ],
      });
    }
  }
  return out;
}

describe('8-12 rep training', () => {
  const r = coach({ workouts: history(), unit: 'lbs' });
  const all = r.cards.map((c) => `${c.tag} ${c.area} ${c.head} ${c.hi} ${c.evidence.map((e) => e.b + ' ' + e.t).join(' ')} ${c.tryText}`).join('\n');

  test('fixed weight at the top of the range is "ready to move up", not a stall to deload', () => {
    const row = r.cards.find((c) => c.area.startsWith('DUMBBELL ROW'))!;
    expect(row.tag).toBe('READY TO MOVE UP');
    expect(row.tryText).toContain('55 lb');
    expect(row.tryText).not.toContain('3 × 8');
  });
  test('evidence shows the sets actually lifted', () => {
    expect(all).toMatch(/\d+ × \d+ → \d+ × \d+/);
  });
  test('the steady climber is preferred over a one-jump accessory', () => {
    const working = r.cards.find((c) => c.tone === 'working')!;
    expect(working.area).toContain('BENCH');
    expect(working.hi).toBe('climbing steadily.');
  });
  test('no bare estimated-max numbers presented as lifted weights', () => {
    for (const c of r.cards) for (const e of c.evidence) {
      if (/^\d+ lb → \d+ lb/.test(e.b)) throw new Error(`Unlabelled estimate: ${e.b}`);
    }
  });
});
