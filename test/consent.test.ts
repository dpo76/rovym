import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { allowBodyweight, bodyweightAllowed, forgetBodyweight } from '../src/app/consent';
import { createRoutine, disconnect, loadBodyweight, loadHevy } from '../src/app/data';
import { coach } from '../src/engine/analyze';
import { sampleHistory } from '../src/engine/sample';

let calls: string[];
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  calls = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url);
    const body = url.startsWith('/api/me') ? { connected: true, username: 'sam' }
      : url.includes('body_measurements') ? { page_count: 1, body_measurements: [{ date: '2026-12-01', weight_kg: 90, fat_percent: 20, waist: 95 }, { date: '2026-12-02', waist: 95 }] }
      : { page_count: 1 };
    return new Response(JSON.stringify(body));
  });
});
afterEach(() => { vi.unstubAllGlobals(); });
const asked = () => calls.some((c) => c.includes('body_measurements'));

test('body measurements are not requested without consent', async () => {
  const d = await loadHevy(() => {});
  expect(asked()).toBe(false);
  expect(d.measurements).toBeNull();
  expect(calls.some((c) => c.includes('routines'))).toBe(false); // never read, only created
});

test('with consent, only dates and weights are kept', async () => {
  allowBodyweight('sam');
  expect((await loadHevy(() => {})).measurements).toEqual([{ date: '2026-12-01', weight_kg: 90 }]);
  expect(await loadBodyweight()).toEqual([{ date: '2026-12-01', weight_kg: 90 }]);
});

test('consent belongs to one account, and can be withdrawn', async () => {
  allowBodyweight('alex');
  await loadHevy(() => {});
  expect(asked()).toBe(false);
  allowBodyweight('sam');
  forgetBodyweight();
  expect(bodyweightAllowed('sam')).toBe(false);
});

test('disconnecting clears consent', async () => {
  allowBodyweight('sam');
  await disconnect();
  expect(bodyweightAllowed('sam')).toBe(false);
});

test('blocked storage means no remembered consent, not a crash', () => {
  vi.stubGlobal('localStorage', { getItem() { throw new Error(); }, setItem() { throw new Error(); }, removeItem() { throw new Error(); } });
  allowBodyweight('sam');
  forgetBodyweight();
  expect(bodyweightAllowed('sam')).toBe(false);
});

test('the comparison appears only with weights, and never on the share card', () => {
  const h = sampleHistory();
  const on = coach({ ...h, unit: 'lbs' });
  const off = coach({ ...h, measurements: [], unit: 'lbs' });
  expect(on.meta.bodyweight).toBe('shown');
  expect(off.meta.bodyweight).toBe('none');
  expect(JSON.stringify(on.cards)).toContain('bodyweight');
  expect(JSON.stringify(off.cards)).not.toContain('bodyweight');
  expect(JSON.stringify(on.share)).not.toContain('bodyweight');
});

test('a full routine list on a free Hevy account is explained', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 403 }));
  const r = await createRoutine({ title: 'ROVYM · Light Bench Press Day' });
  expect(r).toMatchObject({ ok: false });
  expect((r as { message: string }).message).toContain('up to 4 routines');
});
