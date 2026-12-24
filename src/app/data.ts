// Loads a connected user's Hevy data through the ROVYM proxy, a page at a time.
// Everything stays in this browser tab; nothing is saved on the server.
import { bodyweightAllowed, forgetBodyweight } from './consent';
import type { HevyBodyMeasurement, HevyRoutine, HevyTemplate, HevyWorkout, Unit } from '../engine/types';

export interface Loaded {
  workouts: HevyWorkout[];
  templates: HevyTemplate[];
  /** null until the user agrees to the bodyweight comparison (or if loading them failed) */
  measurements: HevyBodyMeasurement[] | null;
  routines: HevyRoutine[];
  unit: Unit;
  username: string | null;
}

export class NotConnected extends Error {}

let refreshing: Promise<boolean> | null = null;

async function refresh(): Promise<boolean> {
  // One refresh at a time: Hevy refresh tokens work once.
  refreshing ??= fetch('/api/me?force=1', { credentials: 'same-origin' })
    .then((r) => r.json() as Promise<{ connected?: boolean }>)
    .then((b) => !!b.connected)
    .finally(() => { setTimeout(() => { refreshing = null; }, 0); });
  return refreshing;
}

async function getJson<T>(path: string, attempt = 0): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin' });
  if (res.status === 401) {
    if (attempt === 0 && (await refresh())) return getJson<T>(path, 1);
    throw new NotConnected('Your Hevy connection has expired.');
  }
  if (res.status === 429 && attempt < 3) {
    const wait = Math.min(30, Number(res.headers.get('retry-after')) || 5 * (attempt + 1));
    await new Promise((r) => setTimeout(r, wait * 1000));
    return getJson<T>(path, attempt + 1);
  }
  if (!res.ok) throw new Error(`Hevy answered with an error (${res.status}).`);
  return res.json() as Promise<T>;
}

async function pages<T>(path: string, key: string, pageSize: number, maxPages: number, onPage?: (done: number, total: number) => void): Promise<T[]> {
  type Page = { page_count?: number } & Record<string, T[] | number | undefined>;
  const first = await getJson<Page>(`/api/hevy/${path}?page=1&pageSize=${pageSize}`);
  const total = Math.min(first.page_count ?? 1, maxPages);
  const out: T[][] = [(first[key] as T[]) ?? []];
  let next = 2, done = 1;
  onPage?.(done, total);
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next <= total) {
      const p = next++;
      const page = await getJson<Page>(`/api/hevy/${path}?page=${p}&pageSize=${pageSize}`);
      out[p - 1] = (page[key] as T[]) ?? [];
      onPage?.(++done, total);
    }
  }));
  return out.flat();
}

export async function loadHevy(onProgress: (label: string, pct: number) => void): Promise<Loaded> {
  const me = await fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json()) as { connected: boolean; username?: string };
  if (!me.connected) throw new NotConnected('Connect your Hevy account to get your check-in.');

  onProgress('Reading your profile', 0.03);
  const info = await getJson<{ data?: { weight_unit?: string } }>('/api/hevy/user/info').catch(() => null);
  const unit: Unit = info?.data?.weight_unit === 'lbs' ? 'lbs' : 'kg';

  onProgress('Reading your exercises', 0.08);
  const templates = await pages<HevyTemplate>('exercise_templates', 'exercise_templates', 100, 20);

  const workouts = await pages<HevyWorkout>('workouts', 'workouts', 10, 200, (d, t) =>
    onProgress(`Reading your workouts (${Math.min(d * 10, t * 10)} of about ${t * 10})`, 0.12 + 0.76 * (d / t)));

  onProgress('Reading your routines', 0.92);
  const [measurements, routines] = await Promise.all([
    bodyweightAllowed(me.username ?? null) ? loadBodyweight().catch(() => null) : null,
    pages<HevyRoutine>('routines', 'routines', 10, 20).catch(() => []),
  ]);

  onProgress('Thinking', 1);
  return { workouts, templates, measurements, routines, unit, username: me.username ?? null };
}

/** Only called after the user agrees. Hevy sends every body measurement together; ROVYM keeps the date and weight. */
export async function loadBodyweight(): Promise<HevyBodyMeasurement[]> {
  const all = await pages<HevyBodyMeasurement>('body_measurements', 'body_measurements', 10, 40);
  return all.filter((m) => m.weight_kg != null).map((m) => ({ date: m.date, weight_kg: m.weight_kg }));
}

export async function createRoutine(routine: unknown): Promise<{ ok: true; title: string } | { ok: false; message: string }> {
  const send = () => fetch('/api/routines', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-rovym': '1' },
    body: JSON.stringify({ routine }),
  });
  let res = await send();
  if (res.status === 401 && (await refresh())) res = await send();
  if (res.ok) return { ok: true, title: (routine as { title: string }).title };
  if (res.status === 401) return { ok: false, message: 'Your Hevy connection expired. Reconnect and try again.' };
  if (res.status === 403) return { ok: false, message: 'Hevy did not allow this. Reconnect to grant routine access.' };
  return { ok: false, message: `Hevy could not save the routine (${res.status}).` };
}

export async function disconnect(): Promise<void> {
  forgetBodyweight();
  await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' });
}

export interface WorkoutVideo {
  workoutId: string;
  index: number;
  title: string;
  date: string;
  exercises: string[];
}

/** Videos attached to the user's recent Hevy workouts (newest first). */
export async function listWorkoutVideos(): Promise<WorkoutVideo[]> {
  const me = await fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json()) as { connected: boolean };
  if (!me.connected) throw new NotConnected('Not connected to Hevy.');
  const workouts = await pages<HevyWorkout>('workouts', 'workouts', 10, 5);
  const out: WorkoutVideo[] = [];
  for (const w of workouts) {
    (w.media ?? []).forEach((m, index) => {
      if (m.type === 'video') out.push({ workoutId: w.id, index, title: w.title, date: w.start_time, exercises: w.exercises.map((e) => e.title) });
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export const workoutVideoUrl = (v: WorkoutVideo, thumb = false) =>
  `/api/hevy/workout-media?workout=${encodeURIComponent(v.workoutId)}&i=${v.index}${thumb ? '&thumb=1' : ''}`;
