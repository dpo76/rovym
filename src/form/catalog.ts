// The exercises ROVYM's form check knows, grouped by movement pattern. Every exercise in a pattern is
// checked with the same measurements, so a new name costs one line here.

export type PatternId =
  | 'squat' | 'deadlift' | 'hinge' | 'lunge' | 'leg-press' | 'leg-extension' | 'leg-curl' | 'hip-thrust' | 'hip-extension'
  | 'hip-spread' | 'calf-raise'
  | 'overhead-press' | 'bench' | 'chest-press' | 'push-up' | 'dip' | 'fly' | 'rear-fly' | 'side-raise' | 'front-raise'
  | 'pulldown' | 'pull-up' | 'row' | 'face-pull' | 'upright-row' | 'straight-arm-pulldown' | 'shrug'
  | 'curl' | 'pushdown' | 'overhead-extension' | 'crunch' | 'leg-raise';

export interface Exercise { name: string; pattern: PatternId }

const LISTS: Record<PatternId, string> = {
  squat: 'Barbell Squat|Front Squat|Goblet Squat|Smith Machine Squat|Box Squat|Pause Squat|Safety Bar Squat|Zercher Squat|Overhead Squat|Bodyweight Squat',
  deadlift: 'Deadlift|Sumo Deadlift|Trap Bar Deadlift|Dumbbell Deadlift|Deficit Deadlift|Rack Pull',
  hinge: 'Romanian Deadlift|Dumbbell Romanian Deadlift|Single Leg Romanian Deadlift|Stiff Leg Deadlift|Good Morning|Cable Pull Through',
  lunge: 'Lunge|Walking Lunge|Reverse Lunge|Dumbbell Lunge|Split Squat|Bulgarian Split Squat|Step Up|Curtsy Lunge|Smith Machine Lunge',
  'leg-press': 'Leg Press|Single Leg Press|Hack Squat|Pendulum Squat|Belt Squat|V Squat',
  'leg-extension': 'Leg Extension|Single Leg Extension',
  'leg-curl': 'Lying Leg Curl|Seated Leg Curl|Standing Leg Curl|Nordic Curl',
  'hip-thrust': 'Hip Thrust|Barbell Hip Thrust|Machine Hip Thrust|Glute Bridge|Single Leg Hip Thrust|Single Leg Glute Bridge',
  'hip-extension': 'Back Extension|Hyperextension|Reverse Hyperextension|Cable Glute Kickback|Machine Glute Kickback',
  'hip-spread': 'Hip Abduction Machine|Hip Adduction Machine|Cable Hip Abduction|Lateral Leg Raise',
  'calf-raise': 'Standing Calf Raise|Smith Machine Calf Raise|Single Leg Calf Raise',
  'overhead-press': 'Shoulder Press|Overhead Press|Seated Shoulder Press|Dumbbell Shoulder Press|Machine Shoulder Press|Smith Machine Shoulder Press|Arnold Press|Push Press|Landmine Press|Behind the Neck Press',
  bench: 'Bench Press|Dumbbell Bench Press|Incline Bench Press|Incline Dumbbell Press|Decline Bench Press|Close Grip Bench Press|Smith Machine Bench Press|Floor Press',
  'chest-press': 'Machine Chest Press|Incline Machine Chest Press|Cable Chest Press|Iso-Lateral Chest Press',
  'push-up': 'Push Up|Incline Push Up|Decline Push Up|Diamond Push Up|Knee Push Up',
  dip: 'Chest Dip|Triceps Dip|Assisted Dip|Bench Dip|Seated Dip Machine',
  fly: 'Dumbbell Fly|Cable Fly|Cable Crossover|Pec Deck|Machine Chest Fly|Incline Dumbbell Fly',
  'rear-fly': 'Reverse Fly|Rear Delt Fly|Reverse Pec Deck|Cable Reverse Fly|Bent Over Lateral Raise',
  'side-raise': 'Lateral Raise|Dumbbell Lateral Raise|Cable Lateral Raise|Machine Lateral Raise|Seated Lateral Raise',
  'front-raise': 'Front Raise|Dumbbell Front Raise|Cable Front Raise|Plate Front Raise',
  pulldown: 'Lat Pulldown|Wide Grip Lat Pulldown|Close Grip Lat Pulldown|Reverse Grip Lat Pulldown|Single Arm Lat Pulldown|Machine Lat Pulldown',
  'pull-up': 'Pull Up|Chin Up|Assisted Pull Up|Neutral Grip Pull Up|Weighted Pull Up',
  row: 'Seated Cable Row|Bent Over Row|Barbell Row|Dumbbell Row|Pendlay Row|T Bar Row|Machine Row|Chest Supported Row|Iso-Lateral Row|Inverted Row|Single Arm Cable Row|Seal Row|Meadows Row',
  'face-pull': 'Face Pull|High Row',
  'upright-row': 'Upright Row|Cable Upright Row|Dumbbell Upright Row',
  'straight-arm-pulldown': 'Straight Arm Pulldown|Dumbbell Pullover|Cable Pullover|Machine Pullover',
  shrug: 'Barbell Shrug|Dumbbell Shrug|Machine Shrug|Trap Bar Shrug',
  curl: 'Biceps Curl|Dumbbell Curl|Barbell Curl|EZ Bar Curl|Hammer Curl|Cable Curl|Preacher Curl|Incline Dumbbell Curl|Concentration Curl|Machine Biceps Curl|Spider Curl|Reverse Curl|Bayesian Curl',
  pushdown: 'Triceps Pushdown|Triceps Rope Pushdown|Single Arm Triceps Pushdown|Triceps Kickback',
  'overhead-extension': 'Overhead Triceps Extension|Cable Overhead Triceps Extension|Skullcrusher|Machine Triceps Extension|JM Press',
  crunch: 'Crunch|Cable Crunch|Machine Crunch|Sit Up|Decline Crunch|V Up',
  'leg-raise': 'Hanging Leg Raise|Lying Leg Raise|Hanging Knee Raise|Captain’s Chair Leg Raise|Reverse Crunch',
};

export const EXERCISES: Exercise[] = (Object.keys(LISTS) as PatternId[])
  .flatMap((pattern) => LISTS[pattern].split('|').map((name) => ({ name, pattern })));

/** Movements checked against real footage. Of the rows, only the cable row has been. */
const TESTED = new Set<PatternId>(['squat', 'deadlift', 'overhead-press', 'pulldown', 'row']);

/** True when a movement has only been tested on simulated lifters, so the app labels it beta. */
export function isBeta(pattern: PatternId, name = ''): boolean {
  return !TESTED.has(pattern) || (pattern === 'row' && !/cable/i.test(name));
}

/** The plain name used when ROVYM recognises the movement but not the exact variation. */
export const PATTERN_NAME = Object.fromEntries((Object.keys(LISTS) as PatternId[]).map((p) => [p, LISTS[p].split('|')[0]])) as Record<PatternId, string>;
PATTERN_NAME.squat = 'Squat';
PATTERN_NAME.dip = 'Dip';
PATTERN_NAME['hip-spread'] = 'Hip Abduction / Adduction';
PATTERN_NAME.curl = 'Biceps Curl';
PATTERN_NAME['leg-curl'] = 'Leg Curl';
PATTERN_NAME['calf-raise'] = 'Calf Raise';
PATTERN_NAME.fly = 'Chest Fly';
PATTERN_NAME.row = 'Row';
PATTERN_NAME.shrug = 'Shrug';
PATTERN_NAME['leg-raise'] = 'Leg Raise';

// Order matters: the more specific wording comes first.
const RULES: [RegExp, PatternId | null][] = [
  // Not judged: holds, carries, explosive lifts and cardio don't have the slow, repeated shape these checks need.
  [/plank|hollow|wall sit|dead hang|l[- ]sit|carry|farmer|clean|snatch|jerk|swing|thruster|burpee|jump|sprint|running|cycling|elliptical|rowing machine|treadmill|stretch|turkish|kettlebell halo|battle rope|sled|twist|wood ?chop|pallof|bird dog|dead bug|clam|wrist|rotation|neck curl|neck extension|\bneck (flexion|harness)/, null],
  [/seated calf/, null], // the knee pad hides the only joints that move
  [/pull through|romanian|\brdl\b|stiff|straight leg deadlift|good ?morning/, 'hinge'],
  [/hip abduct|hip adduct|abductor|adductor|^lateral leg raise|abduction|adduction/, 'hip-spread'],
  [/face pull|high row/, 'face-pull'],
  [/upright row/, 'upright-row'],
  [/straight arm|pull ?over/, 'straight-arm-pulldown'],
  [/rear delt|reverse (pec|fly|cable fly)|cable reverse fly|bent over lateral|rear lateral/, 'rear-fly'],
  [/lateral raise|side raise/, 'side-raise'],
  [/front raise/, 'front-raise'],
  [/pec deck|crossover|\bfl(y|ye|yes|ies)\b|butterfly/, 'fly'],
  [/calf/, 'calf-raise'],
  [/leg raise|knee raise|reverse crunch|toes to bar/, 'leg-raise'],
  [/crunch|sit ?up|\bv up/, 'crunch'],
  [/nordic|leg curl|hamstring curl/, 'leg-curl'],
  [/leg extension|knee extension/, 'leg-extension'],
  [/hip thrust|glute bridge/, 'hip-thrust'],
  [/back extension|hyperextension|glute kickback|hip extension|glute ham/, 'hip-extension'],
  [/lunge|split squat|step ?up/, 'lunge'],
  [/leg press|hack squat|pendulum|belt squat|\bv squat/, 'leg-press'],
  [/(dumbbell|suitcase|kettlebell).*\bsquat|\bsquat.*(dumbbell|suitcase|kettlebell)/, 'leg-press'], // hands hang low, so it's judged on knee depth alone
  [/squat/, 'squat'],
  [/deadlift|rack pull/, 'deadlift'],
  [/shrug/, 'shrug'],
  [/pull ?down/, 'pulldown'],
  [/pull ?up|chin ?up/, 'pull-up'],
  [/push ?up|press ?up/, 'push-up'],
  [/\bdips?\b/, 'dip'],
  [/push ?down|triceps? kickback/, 'pushdown'],
  [/triceps? extension|skull ?crusher|jm press|french press|triceps? press/, 'overhead-extension'],
  [/curl/, 'curl'],
  [/shoulder press|overhead press|military|arnold|push press|landmine.*press|behind the neck press|seated.*(barbell|dumbbell) press|strict press|\bohp\b/, 'overhead-press'],
  [/(machine|cable|iso ?lateral|lever|seated).*chest press|chest press.*(machine|cable|iso ?lateral|lever)/, 'chest-press'],
  [/bench|floor press|chest press|(incline|decline).*press/, 'bench'],
  [/\brows?\b/, 'row'],
];

const tidy = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[-_/()]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The movement pattern for an exercise title (Hevy's, or one a user typed), or null when ROVYM doesn't coach it. */
export function patternFor(title: string): PatternId | null {
  const t = tidy(title);
  for (const [re, p] of RULES) if (re.test(t)) return p;
  return null;
}

/** Exercises whose name contains every typed word. */
export function searchExercises(q: string): Exercise[] {
  const words = tidy(q).split(' ').filter(Boolean);
  return EXERCISES.filter((e) => { const n = tidy(e.name); return words.every((w) => n.includes(w)); });
}
