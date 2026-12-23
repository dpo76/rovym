import { describe, expect, test } from 'vitest';
import { EXERCISES, patternFor, searchExercises } from '../src/form/catalog';
import { checkForm, identify, shortlist } from '../src/form/identify';
import { analyzeMove, SPECS } from '../src/form/moves';
import { moveTrack, MOVES, type Move, type Opts } from './synth-moves';

type Id = keyof typeof SPECS;
const run = (id: Id, o: Opts = {}, m: Move = MOVES[id]) => analyzeMove(moveTrack(m, o), id);
const watch = (r: ReturnType<typeof run>) => r.cards.filter((c) => c.tone === 'watch').map((c) => c.id);

describe('every movement pattern', () => {
  test('has a simulated example', () => { expect(Object.keys(MOVES).sort()).toEqual(Object.keys(SPECS).sort()); });

  test.each(Object.keys(SPECS) as Id[])('%s: counts the reps and finds nothing wrong with good form', (id) => {
    const r = run(id);
    expect(r.problem).toBeUndefined();
    expect(r.reps).toHaveLength(6);
    expect(watch(r)).toEqual([]);
    expect(r.cards.length).toBeGreaterThan(0);
  });

  // Shrugs and calf raises move too little to tell apart from standing still, so they're only ever picked by hand.
  test.each((Object.keys(SPECS) as Id[]).filter((id) => id !== 'shrug' && id !== 'calf-raise'))('%s: is on the short list when identified from the video', (id) => {
    expect(identify(moveTrack(MOVES[id])).patterns).toContain(id);
  });

  test('a confident answer is only given when it is right', () => {
    for (const id of Object.keys(SPECS) as Id[]) {
      const g = identify(moveTrack(MOVES[id]));
      if (g.sure) expect(g.patterns[0]).toBe(id);
    }
  });
});

describe('faults', () => {
  test('half reps', () => {
    expect(watch(run('curl', {}, { ...MOVES.curl, a: { ...MOVES.curl.a, el: 115 } }))).toContain('stretch');
    expect(watch(run('overhead-press', {}, { ...MOVES['overhead-press'], b: { ...MOVES['overhead-press'].b, sh: 125, el: 128 } }))).toContain('depth');
    expect(watch(run('hip-thrust', {}, { ...MOVES['hip-thrust'], b: { ...MOVES['hip-thrust'].b, tilt: -70, hip: 138 } }))).toContain('lockout');
    expect(watch(run('leg-press', {}, { ...MOVES['leg-press'], b: { ...MOVES['leg-press'].b, knee: 125 } }))).toContain('depth');
  });
  test('swinging the torso', () => {
    expect(watch(run('curl', {}, { ...MOVES.curl, b: { ...MOVES.curl.b, tilt: -28 } }))).toContain('swing');
    expect(watch(run('row', {}, { ...MOVES.row, a: { ...MOVES.row.a, tilt: 25 } }))).toContain('swing');
  });
  test('elbows drifting on a curl', () => { expect(watch(run('curl', {}, { ...MOVES.curl, b: { ...MOVES.curl.b, sh: 60 } }))).toContain('elbows'); });
  test('hips sagging in a push-up', () => { expect(watch(run('push-up', {}, { ...MOVES['push-up'], b: { ...MOVES['push-up'].b, hip: 140 } }))).toContain('body'); });
  test('dropping the weight', () => {
    expect(watch(run('curl', { up: 0.4 }))).toContain('tempo');
    expect(watch(run('bench', { down: 0.4 }))).toContain('tempo');
  });
  test('an even set gets no slow-last-rep note', () => { expect(run('bench', { noise: 0.01 }).cards.map((c) => c.id)).not.toContain('speed'); });
  test('range shrinking late in the set', () => {
    const r = run('leg-extension', { reps: 8, at: (rep, b) => (rep >= 6 ? { ...b, knee: 140 } : b) });
    expect(r.cards.find((c) => c.id === 'range')?.head).toBe('Your range shrinks');
  });
  test('hidden hands: a row filmed from behind still counts reps and says what it could not check', () => {
    const r = run('row', { hide: [13, 14, 15, 16] }, { ...MOVES.row, a: { ...MOVES.row.a, tilt: 14 }, b: { ...MOVES.row.b, tilt: -12 }, yaw: -90 });
    expect(r.reps).toHaveLength(6);
    expect(r.cards.map((c) => c.id)).toContain('hidden');
    expect(r.cards.map((c) => c.id)).not.toContain('stretch');
  });
  test('standing still is not a set', () => { expect(run('curl', {}, { ...MOVES.curl, b: MOVES.curl.a }).ok).toBe(false); });
});

describe('settling look-alikes', () => {
  const press = identify(moveTrack(MOVES['overhead-press']));
  test('a shoulder press and a lat pulldown are asked about, not guessed', () => {
    expect(press.sure).toBe(false);
    const s = shortlist(press);
    expect(s.pick).toBeNull();
    expect(s.choices.map((c) => c.pattern)).toEqual(expect.arrayContaining(['overhead-press', 'pulldown']));
  });
  test('the logged Hevy workout settles it, under the name used there', () => {
    expect(shortlist(press, ['Lat Pulldown (Cable)', 'Bicep Curl (Dumbbell)', 'Plank']).pick).toEqual({ name: 'Lat Pulldown (Cable)', pattern: 'pulldown' });
    expect(shortlist(press, ['Lat Pulldown (Cable)', 'Shoulder Press (Dumbbell)']).pick).toBeNull();
  });
  test('the exercise name carries through to the result', () => {
    expect(checkForm(moveTrack(MOVES.row), { name: 'Seated Cable Row', pattern: 'row' }).name).toBe('Seated Cable Row');
  });
});

describe('exercise names', () => {
  test('every listed name also matches its own pattern by wording', () => {
    expect(EXERCISES.filter((e) => patternFor(e.name) !== e.pattern).map((e) => `${e.name} → ${patternFor(e.name)}`)).toEqual([]);
    expect(new Set(EXERCISES.map((e) => e.name)).size).toBe(EXERCISES.length);
  });
  test.each([
    ['Seated Cable Row - V Grip (Cable)', 'row'], ['Lat Pulldown (Cable)', 'pulldown'], ['Shoulder Press (Machine Plates)', 'overhead-press'], ['Seated Overhead Press (Barbell)', 'overhead-press'],
    ['Bench Press (Barbell)', 'bench'], ['Chest Press (Machine)', 'chest-press'], ['Incline Chest Press (Machine)', 'chest-press'], ['Romanian Deadlift (Barbell)', 'hinge'], ['Deadlift (Barbell)', 'deadlift'],
    ['Squat (Smith Machine)', 'squat'], ['Hack Squat (Machine)', 'leg-press'], ['Bulgarian Split Squat', 'lunge'], ['Butterfly (Pec Deck)', 'fly'], ['Rear Delt Reverse Fly (Machine)', 'rear-fly'],
    ['Triceps Rope Pushdown', 'pushdown'], ['Bicep Curl (Dumbbell)', 'curl'], ['Seated Leg Curl (Machine)', 'leg-curl'], ['Hip Abduction (Machine)', 'hip-spread'], ['Chin Up (Weighted)', 'pull-up'],
    ['Skullcrusher (Barbell)', 'overhead-extension'], ['Lateral Raise (Cable)', 'side-raise'], ['Plank', null], ['Farmers Walk', null], ['Power Clean', null], ['Kettlebell Swing', null], ['Seated Calf Raise', null],
  ])('%s', (title, p) => { expect(patternFor(title as string)).toBe(p); });
  test('search matches words in any order', () => { expect(searchExercises('row cable').map((e) => e.name)).toContain('Seated Cable Row'); });
  test('there are plenty', () => { expect(EXERCISES.length).toBeGreaterThan(180); });
});
