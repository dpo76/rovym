import { expect, test } from 'vitest';
import { isBeta } from '../src/form/catalog';

test('only lifts checked on real footage are out of beta', () => {
  expect(isBeta('squat', 'Barbell Squat')).toBe(false);
  expect(isBeta('deadlift', 'Deadlift')).toBe(false);
  expect(isBeta('overhead-press', 'Shoulder Press')).toBe(false);
  expect(isBeta('pulldown', 'Lat Pulldown')).toBe(false);
  expect(isBeta('row', 'Seated Cable Row')).toBe(false);
  expect(isBeta('row', 'Barbell Row')).toBe(true);
  expect(isBeta('curl', 'Biceps Curl')).toBe(true);
});
