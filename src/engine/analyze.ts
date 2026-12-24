// ROVYM analysis engine.
// Finds patterns in a Hevy history and turns them into coaching cards.
// Every claim on a card comes from a number computed here. When the data
// is too thin to support a claim, the claim is left out.

import { DAY, dayDiff, e1rm, linearFit, mean, median } from './stats';
import {
  capitalize, fmtDate, fmtDateYear, fmtLoad, fmtNum, fmtPartOfMonth, load, plural,
  roundLoad, shortName, toDisplay, unitLabel, word, fromDisplay,
} from './format';
import type {
  Card, ChartData, CoachInput, CoachResult, DateRange, HevyBodyMeasurement, HevyTemplate,
  HevyWorkout, RoutineDraft, ShareData, Tone, Unit,
} from './types';

// ---------- thresholds (kept in one place so they are easy to review) ----------
const MIN_WORKOUTS = 8;          // below this, we only give a "not enough data" card
const MIN_DAYS = 28;
const MIN_LIFT_SESSIONS = 6;     // a lift needs this many sessions to be analysed
const MAX_LIFTS = 8;
const STALL_DAYS = 28;           // no new best for this long = stalled
const STALL_MIN_SESSIONS = 3;
const PR_MARGIN = 1.005;         // a session must beat the old best by 0.5%

// ---------- per-lift session records ----------
export interface Session {
  date: Date;
  day: number;        // days since range start
  e1rm: number;       // kg
  topKg: number;
  topReps: number;
  workingSets: number;
  pr: boolean;
  restDays: number;   // full days since the previous workout of any kind
}

export interface Lift {
  templateId: string;
  title: string;
  name: string;       // short lower-case name
  sessions: Session[];
}

export function defaultRange(workouts: HevyWorkout[], weeks = 12): DateRange {
  const times = workouts.map((w) => new Date(w.start_time).getTime()).filter((t) => !Number.isNaN(t));
  const end = times.length ? new Date(Math.max(...times)) : new Date();
  const start = new Date(end.getTime() - weeks * 7 * DAY + DAY);
  return { start: startOfDay(start), end, label: `${weeks}-week block` };
}

function startOfDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function isLoadable(t?: HevyTemplate): boolean {
  if (!t || !t.type) return true;
  return t.type === 'weight_reps';
}

export function buildLifts(workouts: HevyWorkout[], templates: HevyTemplate[], range: DateRange): { lifts: Lift[]; inRange: HevyWorkout[] } {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const all = [...workouts]
    .filter((w) => !Number.isNaN(new Date(w.start_time).getTime()))
    .sort((a, b) => +new Date(a.start_time) - +new Date(b.start_time));

  // Rest days are measured against the previous workout even if it falls before the range.
  const rest = new Map<string, number>();
  for (let i = 0; i < all.length; i++) {
    const prev = all[i - 1];
    rest.set(all[i].id, prev ? Math.max(0, dayDiff(new Date(prev.start_time), new Date(all[i].start_time)) - 1) : 7);
  }

  const startMs = range.start.getTime();
  const endMs = range.end.getTime();
  const inRange = all.filter((w) => {
    const t = new Date(w.start_time).getTime();
    return t >= startMs && t <= endMs;
  });

  // Best e1RM before the range seeds PR detection, so the first sessions in range are not all "PRs".
  const priorBest = new Map<string, number>();
  for (const w of all) {
    if (new Date(w.start_time).getTime() >= startMs) break;
    for (const ex of w.exercises) {
      const best = bestSet(ex.sets);
      if (best) priorBest.set(ex.exercise_template_id, Math.max(priorBest.get(ex.exercise_template_id) ?? 0, best.e1rm));
    }
  }

  const map = new Map<string, Lift>();
  for (const w of inRange) {
    const date = new Date(w.start_time);
    const seen = new Set<string>();
    for (const ex of w.exercises) {
      const id = ex.exercise_template_id;
      if (seen.has(id) || !isLoadable(byId.get(id))) continue;
      const best = bestSet(ex.sets);
      if (!best) continue;
      seen.add(id);
      const title = byId.get(id)?.title ?? ex.title;
      if (!map.has(id)) map.set(id, { templateId: id, title, name: shortName(title), sessions: [] });
      map.get(id)!.sessions.push({
        date,
        day: (date.getTime() - startMs) / DAY,
        e1rm: best.e1rm,
        topKg: best.topKg,
        topReps: best.topReps,
        workingSets: best.workingSets,
        pr: false,
        restDays: rest.get(w.id) ?? 7,
      });
    }
  }

  for (const lift of map.values()) {
    let runBest = priorBest.get(lift.templateId) ?? 0;
    const hadPrior = runBest > 0;
    lift.sessions.forEach((s, i) => {
      if ((i > 0 || hadPrior) && s.e1rm > runBest * PR_MARGIN) s.pr = true;
      runBest = Math.max(runBest, s.e1rm);
    });
  }

  const lifts = [...map.values()]
    .filter((l) => l.sessions.length >= MIN_LIFT_SESSIONS && l.sessions[l.sessions.length - 1].day - l.sessions[0].day >= 21)
    .sort((a, b) => b.sessions.length - a.sessions.length || b.sessions[0].e1rm - a.sessions[0].e1rm)
    .slice(0, MAX_LIFTS);
  return { lifts, inRange };
}

function bestSet(sets: { type: string; weight_kg: number | null; reps: number | null }[]) {
  const working = sets.filter((s) => s.type !== 'warmup' && (s.weight_kg ?? 0) > 0 && (s.reps ?? 0) >= 1 && (s.reps ?? 0) <= 12);
  if (!working.length) return null;
  let bestE = 0, topKg = 0, topReps = 0;
  for (const s of working) {
    const w = s.weight_kg!, r = s.reps!;
    bestE = Math.max(bestE, e1rm(w, r));
    if (w > topKg || (w === topKg && r > topReps)) { topKg = w; topReps = r; }
  }
  return { e1rm: bestE, topKg, topReps, workingSets: working.length };
}

// ---------- findings ----------
interface FrequencyWin { lift: Lift; changeDay: number; changeDate: Date; before: number; after: number; slopeBefore: number; slopeAfter: number; missesBefore: number; missesAfter: number; repsBefore: number; repsAfter: number; setsBefore: number; setsAfter: number }
interface Stall { lift: Lift; sinceDay: number; sinceDate: Date; sessionsSince: number; commonTop: { kg: number; reps: number; count: number }; failedHeavier: number; freq: number; weeks: number }
interface Grind { lift: Lift; recentReps: number[]; typicalReps: number; slowdown: number }
interface RestPattern { prsLong: number; prsShort: number; totalPrs: number; rateLong: number; rateShort: number; workoutsLong: number; workoutsShort: number }

function weeklyFreq(lift: Lift, weeks: number): number[] {
  const f = new Array(weeks).fill(0);
  for (const s of lift.sessions) {
    const w = Math.min(weeks - 1, Math.max(0, Math.floor(s.day / 7)));
    f[w]++;
  }
  return f;
}

function slopePerWeek(sessions: Session[]): number {
  if (sessions.length < 3) return 0;
  return linearFit(sessions.map((s) => s.day), sessions.map((s) => s.e1rm)).slope * 7;
}

function misses(sessions: Session[]): number {
  // A miss: the top set fell more than 2% short of the previous session's estimate.
  let n = 0;
  for (let i = 1; i < sessions.length; i++) if (sessions[i].e1rm < sessions[i - 1].e1rm * 0.98) n++;
  return n;
}

export function findFrequencyWin(lift: Lift, weeks: number): FrequencyWin | null {
  const f = weeklyFreq(lift, weeks);
  let best: { k: number; diff: number } | null = null;
  for (let k = 3; k <= weeks - 3; k++) {
    const before = mean(f.slice(0, k));
    const after = mean(f.slice(k));
    const diff = after - before;
    if (diff >= 0.7 && after >= 1.6 && (!best || diff > best.diff)) best = { k, diff };
  }
  if (!best) return null;
  const firstAfter = lift.sessions.find((s) => s.day >= best!.k * 7);
  const changeDay = firstAfter ? firstAfter.day : best.k * 7;
  const pre = lift.sessions.filter((s) => s.day < changeDay);
  const post = lift.sessions.filter((s) => s.day >= changeDay);
  if (pre.length < 3 || post.length < 3) return null;
  const slopeBefore = slopePerWeek(pre);
  const slopeAfter = slopePerWeek(post);
  if (slopeAfter <= 0 || slopeAfter < 1.8 * Math.max(slopeBefore, 0.1)) return null;
  const wkBefore = Math.max(1, best.k);
  const wkAfter = Math.max(1, weeks - best.k);
  return {
    lift, changeDay, changeDate: firstAfter?.date ?? new Date(),
    before: mean(f.slice(0, best.k)), after: mean(f.slice(best.k)),
    slopeBefore, slopeAfter,
    missesBefore: misses(pre), missesAfter: misses(post),
    repsBefore: Math.round(median(pre.map((s) => s.topReps))), repsAfter: Math.round(median(post.map((s) => s.topReps))),
    setsBefore: pre.reduce((a, s) => a + s.workingSets, 0) / wkBefore,
    setsAfter: post.reduce((a, s) => a + s.workingSets, 0) / wkAfter,
  };
}

export function findStall(lift: Lift, rangeDays: number, weeks: number): Stall | null {
  const s = lift.sessions;
  if (!s.some((x) => x.pr)) {
    // Never improved in range: only call it a stall if it has been flat for the whole range.
    if (s[s.length - 1].day - s[0].day < STALL_DAYS) return null;
  }
  let lastBestIdx = 0;
  let runBest = 0;
  s.forEach((x, i) => { if (x.e1rm > runBest * PR_MARGIN) { runBest = x.e1rm; lastBestIdx = i; } });
  const since = s[lastBestIdx];
  const after = s.slice(lastBestIdx + 1);
  if (rangeDays - since.day < STALL_DAYS || after.length < STALL_MIN_SESSIONS) return null;
  // Gains in the second half of the stall window should be near zero.
  const counts = new Map<string, { kg: number; reps: number; count: number }>();
  for (const x of [since, ...after]) {
    const key = `${x.topKg}x${x.topReps}`;
    const c = counts.get(key) ?? { kg: x.topKg, reps: x.topReps, count: 0 };
    c.count++;
    counts.set(key, c);
  }
  const commonTop = [...counts.values()].sort((a, b) => b.count - a.count || b.kg - a.kg)[0];
  const failedHeavier = after.filter((x) => x.topKg > commonTop.kg && x.topReps < commonTop.reps).length;
  const recent = s.filter((x) => x.day >= rangeDays - 28);
  return {
    lift, sinceDay: since.day, sinceDate: since.date, sessionsSince: after.length,
    commonTop, failedHeavier, freq: recent.length / 4, weeks: Math.round((rangeDays - since.day) / 7),
  };
}

export function findGrind(lift: Lift): Grind | null {
  const s = lift.sessions;
  if (s.length < 8) return null;
  const last3 = s.slice(-3);
  const earlier = s.slice(0, -3);
  const typicalReps = Math.round(median(earlier.map((x) => x.topReps)));
  const recentReps = last3.map((x) => x.topReps);
  if (!(recentReps.every((r) => r <= 2) && typicalReps >= 4)) return null;
  const half = Math.floor(s.length / 2);
  const first = slopePerWeek(s.slice(0, half));
  const second = slopePerWeek(s.slice(half));
  const slowdown = first > 0 ? second / first : 1;
  return { lift, recentReps, typicalReps, slowdown };
}

export function findRestPattern(lifts: Lift[]): RestPattern | null {
  // Compare how often a lift session sets a new best after longer vs shorter rest.
  const all = lifts.flatMap((l) => l.sessions.slice(1));
  const long = all.filter((s) => s.restDays >= 2);
  const short = all.filter((s) => s.restDays < 2);
  const prsLong = long.filter((s) => s.pr).length;
  const prsShort = short.filter((s) => s.pr).length;
  const totalPrs = prsLong + prsShort;
  if (totalPrs < 6 || long.length < 6 || short.length < 6 || prsLong < 4) return null;
  const rateLong = prsLong / long.length;
  const rateShort = prsShort / short.length;
  if (rateLong < 1.6 * Math.max(rateShort, 0.05)) return null;
  return { prsLong, prsShort, totalPrs, rateLong, rateShort, workoutsLong: long.length, workoutsShort: short.length };
}

// ---------- projection ----------
function project(lift: Lift, unit: Unit, fromDay: number, rangeEnd: Date, rangeStart: Date) {
  const recent = lift.sessions.filter((s) => s.day >= fromDay);
  if (recent.length < 4) return null;
  const fit = linearFit(recent.map((s) => s.day), recent.map((s) => s.e1rm));
  if (fit.slope <= 0 || fit.r2 < 0.6) return null;
  const nowKg = Math.max(...lift.sessions.slice(-3).map((s) => s.e1rm));
  const nowDisp = toDisplay(nowKg, unit);
  const step = unit === 'lbs' ? (nowDisp >= 150 ? 25 : 10) : (nowDisp >= 70 ? 10 : 5);
  const target = Math.ceil((nowDisp + 1) / step) * step;
  const daysNeeded = (fromDisplay(target, unit) - nowKg) / fit.slope;
  if (daysNeeded <= 0 || daysNeeded > 200) return null;
  const lastDay = lift.sessions[lift.sessions.length - 1].day;
  const date = new Date(rangeEnd.getTime() + daysNeeded * DAY);
  return { target, date, x: lastDay + daysNeeded, label: `${fmtNum(target)} by ${fmtPartOfMonth(date)}`, rangeStart };
}

// ---------- chart ----------
function chartFor(lift: Lift, unit: Unit, range: DateRange, rangeDays: number, extra?: Partial<ChartData>): ChartData {
  return {
    points: lift.sessions.map((s) => ({ x: s.day, y: Math.round(toDisplay(s.e1rm, unit) * 10) / 10 })),
    xMax: rangeDays,
    startLabel: fmtDate(range.start),
    endLabel: fmtDate(range.end),
    ...extra,
  };
}

// ---------- body ----------
function bodyChange(measurements: HevyBodyMeasurement[], range: DateRange) {
  const ms = measurements
    .filter((m) => m.date)
    .map((m) => ({ ...m, t: new Date(`${m.date}T12:00:00Z`).getTime() }))
    .sort((a, b) => a.t - b.t);
  const near = (target: number, key: 'weight_kg' | 'fat_percent' | 'waist') => {
    let best: (typeof ms)[number] | null = null;
    for (const m of ms) {
      if (m[key] == null) continue;
      if (Math.abs(m.t - target) > 21 * DAY) continue;
      if (!best || Math.abs(m.t - target) < Math.abs(best.t - target)) best = m;
    }
    return best ? (best[key] as number) : null;
  };
  const s = range.start.getTime(), e = range.end.getTime();
  const pick = (key: 'weight_kg' | 'fat_percent' | 'waist') => {
    const a = near(s, key), b = near(e, key);
    return a != null && b != null ? { then: a, now: b } : null;
  };
  return { weight: pick('weight_kg'), fat: pick('fat_percent'), waist: pick('waist') };
}

// ---------- routine drafts ----------
function lightDayRoutine(lift: Lift, kg: number, unit: Unit): RoutineDraft {
  const kgRounded = fromDisplay(roundLoad(toDisplay(kg, unit), unit), unit);
  return {
    title: `ROVYM · Light ${titleCase(lift.name)} Day`,
    notes: `Second ${lift.name} day suggested by ROVYM. Keep your heavy day as it is.`,
    exercises: [{
      exercise_template_id: lift.templateId,
      rest_seconds: 120,
      pinned_notes: [{ content: `3 × 8 at ${fmtLoad(kg, unit)}. Smooth reps, stop 2 short of failure.` }],
      sets: [0, 1, 2].map(() => ({ type: 'normal' as const, weight_kg: Math.round(kgRounded * 100) / 100, reps: 8 })),
    }],
  };
}

function resetRoutine(lift: Lift, kg: number, unit: Unit): RoutineDraft {
  const kgRounded = fromDisplay(roundLoad(toDisplay(kg, unit), unit), unit);
  return {
    title: `ROVYM · ${titleCase(lift.name)} Reset`,
    notes: `Reset suggested by ROVYM: build back with sets of 5.`,
    exercises: [{
      exercise_template_id: lift.templateId,
      rest_seconds: 180,
      pinned_notes: [{ content: `3 × 5 at ${fmtLoad(kg, unit)}. Add one small jump a week while all reps stay clean.` }],
      sets: [0, 1, 2].map(() => ({ type: 'normal' as const, weight_kg: Math.round(kgRounded * 100) / 100, reps: 5 })),
    }],
  };
}

// ---------- the coach ----------
export function coach(input: CoachInput): CoachResult {
  const unit = input.unit;
  const u = unitLabel(unit);
  const range = input.range ?? defaultRange(input.workouts);
  const rangeDays = Math.max(1, (range.end.getTime() - range.start.getTime()) / DAY);
  const weeks = Math.max(1, Math.round(rangeDays / 7));
  const { lifts, inRange } = buildLifts(input.workouts, input.templates ?? [], range);
  const rangeDates = `${fmtDate(range.start)} – ${fmtDateYear(range.end)}`;
  const meta: CoachResult['meta'] = { bodyweight: 'none', rangeLabel: range.label, rangeDates, sessions: inRange.length, weeks, unit, liftsAnalyzed: lifts.map((l) => l.title) };

  if (inRange.length < MIN_WORKOUTS || rangeDays < MIN_DAYS || lifts.length === 0) {
    return {
      meta,
      cards: [{
        id: 'thin', tone: 'info', tag: 'NOT YET', area: 'YOUR DATA',
        head: 'Log a few more weeks and', hi: "I'll have a real read.",
        evidence: [
          { b: `${plural(inRange.length, 'workout')} in this range.`, t: `I need at least ${MIN_WORKOUTS} across ${MIN_DAYS / 7} weeks, with a lift you've done ${MIN_LIFT_SESSIONS}+ times, before I draw conclusions.` },
          { b: 'No guessing.', t: 'A verdict from too little data would just be noise, so I would rather wait.' },
        ],
        tryLabel: 'TRY THIS', tryText: 'Pick a longer range, or keep logging and check back in two weeks.',
      }],
    };
  }

  const cards: Card[] = [];
  const plan: { tone: Tone; b: string; t: string }[] = [];
  const used = new Set<string>();
  const body = bodyChange(input.measurements ?? [], range);

  // 1) What's working: a frequency change that paid off, else the steadiest climber.
  let shareLift: Lift | null = null;
  let shareChart: ChartData | null = null;
  let shareHead = '', shareHi = '', shareSub = '';
  const shareReasons: { b: string; t: string }[] = [];

  const wins = lifts.map((l) => findFrequencyWin(l, weeks)).filter(Boolean) as FrequencyWin[];
  wins.sort((a, b) => b.slopeAfter / Math.max(b.slopeBefore, 0.1) - a.slopeAfter / Math.max(a.slopeBefore, 0.1));
  const win = wins[0];
  if (win) {
    const l = win.lift;
    used.add(l.templateId);
    const first = l.sessions[0], last = l.sessions[l.sessions.length - 1];
    const lastBest = Math.max(...l.sessions.slice(-3).map((s) => s.e1rm));
    const ratio = win.slopeAfter / Math.max(win.slopeBefore, 0.1);
    const daysWord = word(Math.round(win.after));
    const proj = project(l, unit, win.changeDay, range.end, range.start);
    const ev: { b: string; t: string }[] = [
      { b: `${setText(first, unit)} → ${setText(bestRecent(l), unit)}.`, t: `Your estimated max went from gaining about ${fmtNum(Math.max(0, Math.round(toDisplay(win.slopeBefore, unit) * 2) / 2))} to ${fmtNum(Math.round(toDisplay(win.slopeAfter, unit) * 2) / 2)} ${u} a week after you went to ${daysWord} ${l.name} days on ${fmtDate(win.changeDate)}.` },
    ];
    if (win.repsAfter > win.repsBefore && win.missesBefore > win.missesAfter) {
      ev.push({ b: 'Fewer grinders.', t: `Top sets moved from ${fmtNum(win.repsBefore)} reps to ${fmtNum(win.repsAfter)}. You missed ${plural(win.missesBefore, 'time')} before, ${win.missesAfter ? plural(win.missesAfter, 'time') : 'zero'} since.` });
    } else {
      ev.push({ b: 'More frequent, not harder.', t: `Weekly ${l.name} sets went from ${fmtNum(Math.round(win.setsBefore))} to ${fmtNum(Math.round(win.setsAfter))}, spread over more days.` });
    }
    const head = `${capitalize(word(Math.round(win.after)))} ${l.name} days a week is`;
    cards.push({
      id: `win-${l.templateId}`, tone: 'working', tag: 'WORKING', area: l.title.toUpperCase(),
      head, hi: "what's working.",
      evidence: ev,
      tryLabel: 'KEEP DOING',
      tryText: proj ? `Hold ${daysWord} days. At this pace, ${fmtNum(proj.target)} ${u} lands around ${fmtPartOfMonth(proj.date)}.` : `Hold ${daysWord} days a week and keep adding weight in small jumps.`,
      chart: chartFor(l, unit, range, rangeDays, {
        marker: { x: win.changeDay, label: fmtDate(win.changeDate), sub: `${ordinal(Math.round(win.after))} ${l.name} day added` },
        projection: proj ? { x: proj.x, y: proj.target, label: proj.label } : undefined,
      }),
    });
    plan.push({ tone: 'working', b: `${capitalize(l.name)}:`, t: `change nothing. ${capitalize(daysWord)} days stays.` });
    shareLift = l;
    shareHead = head; shareHi = "what's working.";
    shareSub = `Est. 1RM ${fmtLoad(first.e1rm, unit)} → ${fmtLoad(lastBest, unit)}, and it climbed ${fmtNum(Math.round(ratio))}× faster after you added a ${ordinal(Math.round(win.after))} day.`;
    shareReasons.push(...ev);
    shareChart = cards[cards.length - 1].chart!;
    void last;
  } else {
    // Steadiest climber: a real trend, not one lucky jump.
    // A lift that is grinding gets the watch card below, not praise for climbing.
    const climbers = lifts
      .filter((l) => !findGrind(l))
      .map((l) => ({ l, fit: linearFit(l.sessions.map((s) => s.day), l.sessions.map((s) => s.e1rm)), jump: biggestJump(l) }))
      .filter((c) => c.fit.slope > 0 && c.fit.r2 >= 0.5 && bestRecent(c.l).e1rm > c.l.sessions[0].e1rm * 1.03)
      .map((c) => ({ ...c, score: c.fit.r2 * (bestRecent(c.l).e1rm - c.l.sessions[0].e1rm) * (c.jump.share > 0.6 ? 0.3 : 1) }))
      .sort((a, b) => b.score - a.score);
    const c = climbers[0];
    if (c) {
      const l = c.l;
      used.add(l.templateId);
      const first = l.sessions[0];
      const best = bestRecent(l);
      const freq = l.sessions.length / weeks;
      const proj = project(l, unit, Math.max(0, rangeDays - 42), range.end, range.start);
      const steady = c.jump.share <= 0.6;
      const ev = [
        { b: `${setText(first, unit)} → ${setText(best, unit)}.`, t: `Your estimated max is up ${Math.round((best.e1rm / first.e1rm - 1) * 100)}% in ${plural(weeks, 'week')}, about ${fmtNum(Math.round(toDisplay(c.fit.slope * 7, unit) * 2) / 2)} ${u} a week.` },
        steady
          ? { b: 'Steady, not lucky.', t: `${plural(l.sessions.length, 'session')}, about ${fmtNum(Math.round(freq * 10) / 10)} a week, and no single jump made up most of the gain.` }
          : { b: 'Mostly one jump.', t: `Most of the gain came on ${fmtDate(c.jump.date)}, from ${setText(c.jump.from, unit)} to ${setText(c.jump.to, unit)}. Since then it has moved more slowly.` },
      ];
      const head = `Your ${l.name} is`;
      const hi = steady ? 'climbing steadily.' : 'moving up.';
      cards.push({
        id: `climb-${l.templateId}`, tone: 'working', tag: 'WORKING', area: l.title.toUpperCase(),
        head, hi, evidence: ev,
        tryLabel: 'KEEP DOING',
        tryText: proj ? `Keep the same rhythm. At this pace, your estimated max reaches ${fmtNum(proj.target)} ${u} around ${fmtPartOfMonth(proj.date)}.` : 'Keep the same rhythm and keep adding weight in small jumps.',
        chart: chartFor(l, unit, range, rangeDays, { projection: proj ? { x: proj.x, y: proj.target, label: proj.label } : undefined }),
      });
      plan.push({ tone: 'working', b: `${capitalize(l.name)}:`, t: 'keep the same rhythm.' });
      shareLift = l; shareHead = head; shareHi = hi;
      shareSub = `Top set ${setText(first, unit)} → ${setText(best, unit)} in ${plural(weeks, 'week')}.`;
      shareReasons.push(...ev);
      shareChart = cards[cards.length - 1].chart!;
    }
  }

  // Strength for bodyweight, folded into the working card.
  if (body.weight) meta.bodyweight = 'flat';
  if (shareLift && body.weight && cards.length) {
    const first = shareLift.sessions[0];
    const lastBest = Math.max(...shareLift.sessions.slice(-3).map((s) => s.e1rm));
    const rThen = first.e1rm / body.weight.then;
    const rNow = lastBest / body.weight.now;
    if (rNow > rThen + 0.05) {
      const dw = load(body.weight.now - body.weight.then, unit);
      const bwText = dw < 0 ? `while bodyweight went down ${fmtNum(Math.abs(dw))} ${u}` : dw > 0 ? `with bodyweight up ${fmtNum(dw)} ${u}` : 'at the same bodyweight';
      cards[0].evidence.push({ b: `Estimated max ${rThen.toFixed(1)}× → ${rNow.toFixed(1)}× bodyweight,`, t: `${bwText}.` });
      meta.bodyweight = 'shown';
    }
  }

  // 2) Stalls.
  const stalls = lifts.filter((l) => !used.has(l.templateId)).map((l) => findStall(l, rangeDays, weeks)).filter(Boolean) as Stall[];
  stalls.sort((a, b) => a.sinceDay - b.sinceDay);
  for (const st of stalls.slice(0, 2)) {
    const l = st.lift;
    used.add(l.templateId);
    const top = `${fmtNum(load(st.commonTop.kg, unit))} × ${st.commonTop.reps}`;
    const chart = chartFor(l, unit, range, rangeDays);
    if (st.commonTop.reps >= 10 && st.commonTop.count >= 3) {
      // Owning the top of an 8-12 range is a signal to add weight, not a stall to fix.
      const step = unit === 'lbs' ? fromDisplay(5, unit) : 2.5;
      const nextKg = st.commonTop.kg + step;
      cards.push({
        id: `ready-${l.templateId}`, tone: 'watch', tag: 'READY TO MOVE UP', area: l.title.toUpperCase(),
        head: `You've owned ${top} on ${l.name} for`, hi: `${plural(Math.max(4, st.weeks), 'week')}.`,
        evidence: [
          { b: `${plural(st.commonTop.count, 'session')} at ${top}`, t: `since ${fmtDate(st.sinceDate)}, without a heavier top set.` },
          { b: `${st.commonTop.reps} reps is the top of a typical 8–12 range,`, t: 'so the next step is weight, not more of the same.' },
        ],
        tryLabel: 'TRY THIS',
        tryText: `If it feels solid, go up to ${fmtLoad(nextKg, unit)}. Expect 8–10 reps, then build back to ${st.commonTop.reps} before the next jump.`,
        chart,
      });
      plan.push({ tone: 'watch', b: `${capitalize(l.name)}:`, t: `move up to ${fmtLoad(nextKg, unit)} and build back to ${st.commonTop.reps}.` });
      continue;
    }
    const oneDay = st.freq <= 1.25;
    const lightKg = st.commonTop.kg * 0.87;
    const ev = [
      { b: st.commonTop.count >= 3 ? `Same ${top}` : `No new best`, t: st.commonTop.count >= 3 ? `in ${plural(st.commonTop.count, 'session')} since ${fmtDate(st.sinceDate)}.${st.failedHeavier ? ` ${capitalize(word(st.failedHeavier))} heavier ${st.failedHeavier === 1 ? 'attempt' : 'attempts'} came up short on reps.` : ''}` : `in ${plural(st.sessionsSince, 'session')} since ${fmtDate(st.sinceDate)}.` },
      oneDay
        ? { b: 'Still one day a week,', t: win && win.lift.templateId !== l.templateId ? `the same setup your ${win.lift.name} had before it took off.` : 'so each session has to carry all the progress.' }
        : { b: `${fmtNum(Math.round(st.freq * 10) / 10)} sessions a week,`, t: 'so frequency is not the problem. The stimulus has gone stale.' },
    ];
    cards.push({
      id: `stall-${l.templateId}`, tone: 'stalled', tag: 'STALLED', area: l.title.toUpperCase(),
      head: `${capitalize(l.name)} has been flat for`, hi: `${plural(Math.max(4, st.weeks), 'week')}.`,
      evidence: ev,
      tryLabel: 'TRY THIS',
      tryText: oneDay
        ? `Add a lighter second ${l.name} day: 3 × 8 at ${fmtLoad(lightKg, unit)}. Keep the heavy day as is.`
        : `Switch to 3 × 8 at ${fmtLoad(lightKg, unit)} for three weeks, then test your old top set again.`,
      chart,
      action: oneDay ? { label: 'Add to my routines', routine: lightDayRoutine(l, lightKg, unit) } : undefined,
    });
    plan.push({ tone: 'stalled', b: `${capitalize(l.name)}:`, t: oneDay ? `add the light second day, 3 × 8 at ${fmtLoad(lightKg, unit)}.` : `three weeks of 3 × 8 at ${fmtLoad(lightKg, unit)}.` });
  }

  // 3) Grinding.
  const grinds = lifts.filter((l) => !used.has(l.templateId)).map(findGrind).filter(Boolean) as Grind[];
  for (const g of grinds.slice(0, 1)) {
    const l = g.lift;
    used.add(l.templateId);
    const first = l.sessions[0];
    const lastBest = Math.max(...l.sessions.slice(-3).map((s) => s.e1rm));
    const top = l.sessions[l.sessions.length - 1].topKg;
    const resetKg = top * 0.9;
    const slowText = g.slowdown < 0.6 ? ` Weekly gains have ${g.slowdown < 0.4 ? 'more than halved' : 'roughly halved'} since the first half of the block.` : '';
    cards.push({
      id: `grind-${l.templateId}`, tone: 'watch', tag: 'WATCH', area: l.title.toUpperCase(),
      head: `${capitalize(l.name)} is climbing, but you're`, hi: 'running out of reps.',
      evidence: [
        { b: `Estimated max ${fmtLoad(first.e1rm, unit)} → ${fmtLoad(lastBest, unit)},`, t: `but the last three top sets were ${g.recentReps.join(', ').replace(/, (\d+)$/, ' and $1')} ${g.recentReps.every((r) => r === 1) ? 'rep' : 'reps'}.${slowText}` },
        { b: 'Your best progress', t: `came when top sets were around ${fmtNum(g.typicalReps)} reps.` },
      ],
      tryLabel: 'TRY THIS',
      tryText: `Drop about 10% to ${fmtLoad(resetKg, unit)} and build back with sets of 5.`,
      chart: chartFor(l, unit, range, rangeDays),
      action: { label: 'Add to my routines', routine: resetRoutine(l, resetKg, unit) },
    });
    plan.push({ tone: 'watch', b: `${capitalize(l.name)}:`, t: `reset to ${fmtLoad(resetKg, unit)} × 5 and build back up.` });
  }

  // 4) Recovery pattern.
  const rp = findRestPattern(lifts);
  if (rp) {
    const longPct = Math.round(rp.rateLong * 100), shortPct = Math.round(rp.rateShort * 100);
    cards.push({
      id: 'rest', tone: 'pattern', tag: 'PATTERN', area: 'RECOVERY',
      head: rp.prsLong >= 8 ? 'Your best sessions come after' : 'Early signal: your PRs come more often after', hi: 'two rest days.',
      evidence: [
        { b: `${longPct}% of lifts set a new best`, t: `after two or more rest days. After one day or less, it was ${shortPct}%.` },
        { b: `${rp.prsLong} of your ${rp.totalPrs} PRs`, t: `came after longer breaks, even though only ${rp.workoutsLong} of your ${rp.workoutsLong + rp.workoutsShort} lift sessions did.${rp.prsLong < 8 ? ' That is a small sample, so treat it as a hunch to test, not a rule.' : ''}` },
      ],
      tryLabel: 'TRY THIS',
      tryText: 'Put your heaviest lift of the week right after your longest break.',
    });
  }

  // 5) Nothing actionable beyond the win? Say so honestly.
  if (cards.length === 0) {
    cards.push({
      id: 'steady', tone: 'info', tag: 'HOLDING', area: 'YOUR LIFTS',
      head: 'No clear trend yet.', hi: 'Here is why.',
      evidence: [
        { b: `${plural(lifts.length, 'lift')} analysed`, t: `(${lifts.map((l) => l.name).join(', ')}). None moved enough, up or down, to call it.` },
        { b: 'Not a bad sign.', t: 'Flat stretches are normal. A longer range often shows the real direction.' },
      ],
      tryLabel: 'TRY THIS', tryText: 'Widen the range, or keep logging and check back in two weeks.',
    });
  }

  // 6) The plan.
  if (plan.length >= 2) {
    const order: Tone[] = ['stalled', 'watch', 'working'];
    const items = [...plan].sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone)).slice(0, 3).map((p, i) => ({ n: i + 1, ...p }));
    const next = new Date(range.end.getTime() + 14 * DAY);
    const firstFix = items.find((i) => i.tone !== 'working');
    cards.push({
      id: 'plan', tone: 'plan', tag: 'NEXT 2 WEEKS', area: 'YOUR PLAN',
      head: `${capitalize(word(items.length))} things to work on,`, hi: 'in order.',
      evidence: [], items,
      tryLabel: 'NEXT CHECK-IN',
      tryText: firstFix ? `${fmtDate(next)}. I'll tell you whether the ${firstFix.b.replace(':', '').toLowerCase()} change is working.` : `${fmtDate(next)}. I'll check whether the trend holds.`,
    });
  }

  // Share card data.
  let share: ShareData | undefined;
  if (shareLift && shareChart) {
    const watchCard = cards.find((c) => c.tone === 'stalled' || (c.tone === 'watch' && !c.id.startsWith('ready-')));
    share = {
      liftTitle: shareLift.title,
      verdictHead: shareHead, verdictHi: shareHi, sub: shareSub,
      reasons: shareReasons.slice(0, 2),
      watch: watchCard ? { b: `Watch: ${watchCard.head.replace(/ (has been flat for|is climbing, but you're)$/, '')} ${watchCard.tone === 'stalled' ? 'is flat.' : 'is grinding.'}`, t: watchCard.tryText } : undefined,
      chart: shareChart,
      sessions: inRange.length,
      rangeLabel: range.label,
      rangeDates,
    };
  }

  return { cards, share, meta };
}

function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function setText(s: Session, unit: Unit): string {
  return `${fmtNum(load(s.topKg, unit))} × ${s.topReps}`;
}

function bestRecent(l: Lift): Session {
  return l.sessions.slice(-3).reduce((a, b) => (b.e1rm > a.e1rm ? b : a));
}

/** Share of the total gain that came from the single biggest session-to-session jump in best-so-far. */
function biggestJump(l: Lift): { share: number; date: Date; from: Session; to: Session } {
  let best = l.sessions[0], biggest = 0, at = l.sessions[0], prev = l.sessions[0];
  for (const s of l.sessions.slice(1)) {
    if (s.e1rm > best.e1rm) {
      const jump = s.e1rm - best.e1rm;
      if (jump > biggest) { biggest = jump; at = s; prev = best; }
      best = s;
    }
  }
  const total = best.e1rm - l.sessions[0].e1rm;
  return { share: total > 0 ? biggest / total : 0, date: at.date, from: prev, to: at };
}

function ordinal(n: number): string {
  return ['zeroth', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'][n] ?? `${n}th`;
}
