// Shapes from the Hevy public API (https://api.hevyapp.com), trimmed to what ROVYM reads.

export interface HevySet {
  index?: number;
  type: string; // warmup | normal | failure | dropset
  weight_kg: number | null;
  reps: number | null;
  rpe?: number | null;
  distance_meters?: number | null;
  duration_seconds?: number | null;
}

export interface HevyExercise {
  index?: number;
  title: string;
  exercise_template_id: string;
  sets: HevySet[];
}

export interface HevyWorkout {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  routine_id?: string | null;
  exercises: HevyExercise[];
  /** images and videos attached to the workout */
  media?: { type: 'image' | 'video'; url: string; thumbnail_url?: string }[];
}

export interface HevyTemplate {
  id: string;
  title: string;
  type?: string; // weight_reps, reps_only, duration...
  primary_muscle_group?: string;
  equipment?: string;
  is_custom?: boolean;
}

export interface HevyBodyMeasurement {
  date: string; // YYYY-MM-DD
  weight_kg?: number | null;
  fat_percent?: number | null;
  waist?: number | null; // cm
}

export interface HevyRoutine {
  id: string;
  title: string;
  folder_id?: number | null;
  exercises: { exercise_template_id: string; title: string }[];
}

export type Unit = 'kg' | 'lbs';

export interface DateRange {
  start: Date;
  end: Date;
  label: string;
}

export interface CoachInput {
  workouts: HevyWorkout[];
  templates?: HevyTemplate[];
  measurements?: HevyBodyMeasurement[];
  routines?: HevyRoutine[];
  unit: Unit;
  range?: DateRange;
}

export type Tone = 'working' | 'stalled' | 'watch' | 'pattern' | 'plan' | 'info';

export interface ChartData {
  /** x = days from range start, y = estimated 1RM in the display unit */
  points: { x: number; y: number }[];
  xMax: number;
  marker?: { x: number; label: string; sub: string };
  projection?: { x: number; y: number; label: string };
  startLabel: string;
  endLabel: string;
}

/** A body ready to POST to /v1/routines. */
export interface RoutineDraft {
  title: string;
  notes: string;
  exercises: {
    exercise_template_id: string;
    rest_seconds: number;
    pinned_notes: { content: string }[];
    sets: { type: 'normal'; weight_kg: number; reps: number }[];
  }[];
}

export interface Card {
  id: string;
  tone: Tone;
  tag: string;
  area: string;
  head: string;
  hi: string;
  evidence: { b: string; t: string }[];
  tryLabel: string;
  tryText: string;
  chart?: ChartData;
  items?: { n: number; tone: Tone; b: string; t: string }[];
  action?: { label: string; routine: RoutineDraft };
}

export interface ShareData {
  liftTitle: string;
  verdictHead: string;
  verdictHi: string;
  sub: string;
  reasons: { b: string; t: string }[];
  watch?: { b: string; t: string };
  chart: ChartData;
  sessions: number;
  rangeLabel: string;
  rangeDates: string;
}

export interface CoachResult {
  cards: Card[];
  share?: ShareData;
  meta: {
    rangeLabel: string;
    rangeDates: string;
    sessions: number;
    weeks: number;
    unit: Unit;
    liftsAnalyzed: string[];
    /** none: no weight logged near both ends of the range; flat: logged, but no clear gain for bodyweight; shown: on the working card */
    bodyweight: 'none' | 'flat' | 'shown';
  };
}
