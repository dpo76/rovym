import type { Tone } from '../engine/types';

export const C = {
  bg: '#0D110F',
  card: '#161D19',
  fg: '#F2F5F0',
  muted: '#A3ADA5',
  track: '#28322C',
  volt: '#D4FF3A',
  onVolt: '#0D110F',
};

export const TONE: Record<Tone, string> = {
  working: '#D4FF3A',
  stalled: '#FF9A5C',
  watch: '#F5D25B',
  pattern: '#5EE6C8',
  plan: '#D4FF3A',
  info: '#A3ADA5',
};

