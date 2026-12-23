// Shapes for ROVYM's form check. Body points come from a pose model (MediaPipe Pose,
// 33 points) as fractions of the frame: x from the left edge, y from the top.

import type { PatternId } from './catalog';

export type Lift = 'squat' | 'deadlift';

export interface Point {
  x: number;
  y: number;
  /** 0–1: how sure the model is that this point is visible */
  v: number;
}

export interface PoseFrame {
  /** seconds from the start of the video */
  t: number;
  /** 33 MediaPipe pose points, or null when no person was found in this frame */
  pts: Point[] | null;
  /** the same 33 points as estimated 3D positions in metres (hips at the centre, y pointing down), when available */
  world?: Point3[] | null;
}

export interface Point3 { x: number; y: number; z: number; v: number }

export interface PoseTrack {
  frames: PoseFrame[];
  /** video size in pixels, so angles are measured in true proportions */
  width: number;
  height: number;
}

export type FormTone = 'working' | 'watch' | 'info';

export interface FormCard {
  id: string;
  tone: FormTone;
  tag: string;
  area: string;
  head: string;
  hi: string;
  evidence: { b: string; t: string }[];
  tryLabel: string;
  tryText: string;
  /** a moment in the video that shows this verdict best */
  at?: { t: number; rep: number };
}

export interface RepMetrics {
  rep: number;
  start: number;
  bottom: number;
  end: number;
  /** seconds */
  down: number;
  up: number;
  [key: string]: number;
}

/** Where the camera was: side on, slightly angled side, three-quarter, straight in front, or behind. */
export type View = 'side' | 'angled' | 'three-quarter' | 'front' | 'back';

export interface FormResult {
  lift: PatternId;
  /** the exercise as the user knows it */
  name?: string;
  view?: View;
  ok: boolean;
  /** why the video couldn't be judged, when ok is false */
  problem?: string;
  reps: RepMetrics[];
  cards: FormCard[];
  side: 'left' | 'right';
  meta: { frames: number; seconds: number; detected: number };
}

/** MediaPipe Pose point numbers ROVYM uses. */
export const P = {
  nose: 0,
  lShoulder: 11, rShoulder: 12,
  lElbow: 13, rElbow: 14,
  lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24,
  lKnee: 25, rKnee: 26,
  lAnkle: 27, rAnkle: 28,
  lHeel: 29, rHeel: 30,
  lToe: 31, rToe: 32,
} as const;
