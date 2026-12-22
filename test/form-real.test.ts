// Real footage: body points read by MediaPipe from public-domain US Marine Corps training videos
// (DVIDS 548431 barbell deadlift, 548426 barbell back squat, 548443 bodyweight squat). All three
// demonstrate correct form, so ROVYM must find the reps and raise no false faults.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { analyzeForm } from '../src/form/analyze';
import type { PoseTrack } from '../src/form/types';

function load(name: string): PoseTrack {
  const raw = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')) as {
    width: number; height: number; frames: [number, ([number, number, number] | 0)[] | null][];
  };
  return {
    width: raw.width,
    height: raw.height,
    frames: raw.frames.map(([t, pts]) => ({ t, pts: pts ? pts.map((p) => (p ? { x: p[0], y: p[1], v: p[2] } : { x: 0, y: 0, v: 0 })) : null })),
  };
}

describe('real footage', () => {
  test('side-view deadlift: 5 reps, no false faults', () => {
    const r = analyzeForm(load('deadlift-side'), 'deadlift');
    expect(r.view).toBe('side');
    expect(r.ok).toBe(true);
    expect(r.reps).toHaveLength(5);
    expect(r.cards.filter((c) => c.tone === 'watch')).toEqual([]);
    for (const rep of r.reps) expect(rep.drift).toBeLessThan(0.08);
  });

  test('three-quarter back squat: 7 reps at depth, limited checks, says so', () => {
    const r = analyzeForm(load('backsquat-angled'), 'squat');
    expect(r.view).toBe('three-quarter');
    expect(r.reps).toHaveLength(7);
    expect(r.cards.filter((c) => c.tone === 'watch')).toEqual([]);
    expect(r.cards.find((c) => c.id === 'depth')?.hi).toBe('at or below parallel on all 7 reps.');
    expect(r.cards.find((c) => c.id === 'depth')?.tryText).toContain('only checks depth, hips and bar speed');
  });

  test('three-quarter front air squat: 5 deep reps, no false faults', () => {
    // This view used to be refused; side-view angle maths gave nonsense here. Up-and-down measures work.
    const r = analyzeForm(load('airsquat-threequarter'), 'squat');
    expect(r.view).toBe('three-quarter');
    expect(r.reps).toHaveLength(5);
    expect(r.cards.filter((c) => c.tone === 'watch')).toEqual([]);
  });

  test('the wrong lift is named', () => {
    expect(analyzeForm(load('deadlift-side'), 'squat').problem).toContain('looks like a deadlift');
    expect(analyzeForm(load('backsquat-angled'), 'deadlift').problem).toContain('looks like a squat');
  });
});
