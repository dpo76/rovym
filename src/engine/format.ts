import { KG_TO_LB } from './stats';
import type { Unit } from './types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function toDisplay(kg: number, unit: Unit): number {
  return unit === 'lbs' ? kg * KG_TO_LB : kg;
}

/** Round to the plates people actually load: 5 lb or 2.5 kg. */
export function roundLoad(value: number, unit: Unit): number {
  const step = unit === 'lbs' ? 5 : 2.5;
  return Math.round(value / step) * step;
}

export function load(kg: number, unit: Unit): number {
  return roundLoad(toDisplay(kg, unit), unit);
}

export function fromDisplay(value: number, unit: Unit): number {
  return unit === 'lbs' ? value / KG_TO_LB : value;
}

export function unitLabel(unit: Unit): string {
  return unit === 'lbs' ? 'lb' : 'kg';
}

export function fmtNum(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

export function fmtLoad(kg: number, unit: Unit): string {
  return `${fmtNum(load(kg, unit))} ${unitLabel(unit)}`;
}

export function fmtDate(d: Date): string {
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

export function fmtDateYear(d: Date): string {
  return `${fmtDate(d)}, ${d.getUTCFullYear()}`;
}

/** "early March", "mid-April", "late May" */
export function fmtPartOfMonth(d: Date): string {
  const day = d.getUTCDate();
  const m = MONTHS_LONG[d.getUTCMonth()];
  if (day <= 10) return `early ${m}`;
  if (day <= 20) return `mid-${m}`;
  return `late ${m}`;
}

/** "Bench Press (Barbell)" -> "bench press" */
export function shortName(title: string): string {
  return title.replace(/\s*\(.*?\)\s*/g, ' ').trim().toLowerCase();
}

export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${fmtNum(n)} ${n === 1 ? one : many}`;
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export function word(n: number): string {
  return n >= 0 && n <= 10 && Number.isInteger(n) ? WORDS[n] : fmtNum(n);
}
