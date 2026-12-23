import { expect, test } from 'vitest';
import { missingTimes } from '../src/form/pose';

test('reads every frame when nothing was read during playback', () => {
  const t = missingTimes([], 5, 10);
  expect(t[0]).toBeCloseTo(0);
  expect(t).toHaveLength(50);
});
test('leaves a full read alone and fills only real gaps', () => {
  const full = Array.from({ length: 51 }, (_, i) => i / 10);
  expect(missingTimes(full, 5, 10)).toEqual([]);
  const filled = missingTimes(full.filter((x) => x < 2 || x > 2.95), 5, 10);
  expect(filled.length).toBeGreaterThanOrEqual(9);
  expect(Math.min(...filled)).toBeGreaterThan(1.9);
  expect(Math.max(...filled)).toBeLessThan(3);
});
