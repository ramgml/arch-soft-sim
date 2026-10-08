// Number formatting: integers as-is, everything else with 2 decimals.
import type { Locale, MessageKey } from './i18n';
import { t } from './i18n';

export function fmtNum(v: number | undefined): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  if (!Number.isFinite(v)) return String(v);
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(2);
}

// ---- virtual time (engine § 2 VT-1: integer µs) ----------------------------
//
// Everything time-like is authored in µs (scenario params, fault moments, the
// time metrics of engine § 5.2); raw µs are unreadable (60000000). ONE
// formatter picks the display unit (µs/ms/s) and localizes the label so every
// panel agrees — the faults list shows "5 s", the inspector and the objectives
// must show the same value the same way.

/** Display unit for a virtual-time value. */
export type TimeUnit = 'µs' | 'ms' | 's';

const UNIT_KEYS: Record<TimeUnit, MessageKey> = { 'µs': 'unit.us', ms: 'unit.ms', s: 'unit.s' };

/** Core metric ids whose values are virtual-time durations in µs (engine § 5.2:
 *  latency percentiles, event-loop lag, staleness). */
export const TIME_METRICS: ReadonlySet<string> = new Set([
  'latency_p50',
  'latency_p95',
  'latency_p99',
  'event_loop_lag',
  'staleness',
]);

export function isTimeMetric(metric: string | undefined): boolean {
  return metric !== undefined && TIME_METRICS.has(metric);
}

/** µs unit markers accepted in authored labels/docs ("Breaker window, µs" /
 *  "Окно предохранителя, мкс" / "Fault moment, microseconds"). */
const TIME_LABEL_RE = /(?:µs|μs|\bus\b|мкс|микросекунд|microsecond)/i;

/** True when an authored label/doc marks its value as µs — such values render
 *  as durations and their inputs accept both formats. */
export function isTimeLabel(...parts: (string | undefined)[]): boolean {
  return parts.some((p) => p !== undefined && TIME_LABEL_RE.test(p));
}

/** The display unit for a µs value: ≥ 10⁶ → s, ≥ 10³ → ms (DoD: values
 *  ≥ 1000 µs never render as µs), otherwise µs. */
export function pickUnit(us: number): TimeUnit {
  const a = Math.abs(us);
  if (a >= 1_000_000) return 's';
  if (a >= 1000) return 'ms';
  return 'µs';
}

/** µs value converted into `unit`. */
export function toUnit(us: number, unit: TimeUnit): number {
  return unit === 's' ? us / 1_000_000 : unit === 'ms' ? us / 1000 : us;
}

/** Localized unit label: en µs/ms/s, ru мкс/мс/с. */
export function unitLabel(unit: TimeUnit, locale: Locale): string {
  return t(locale, UNIT_KEYS[unit]);
}

/** Value in display units: integers as-is, fractions trimmed to 2 decimals. */
function unitNumber(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  return String(Number(v.toFixed(2)));
}

/** Format a virtual-time value (µs) for display: "500 µs" / "600 ms" / "60 s".
 *  The unit is picked automatically; `unit` forces one (µs/ms/s). */
export function fmtDuration(us: number | undefined, locale: Locale, unit: TimeUnit | 'auto' = 'auto'): string {
  if (us === undefined || us === null || Number.isNaN(us)) return '—';
  const u = unit === 'auto' ? pickUnit(us) : unit;
  return `${unitNumber(toUnit(us, u))} ${unitLabel(u, locale)}`;
}

/** Unit suffixes accepted by parseDuration — en + ru labels (case-insensitive). */
const PARSE_UNITS: Record<string, TimeUnit> = {
  '': 'µs',
  'µs': 'µs',
  'μs': 'µs',
  us: 'µs',
  'мкс': 'µs',
  ms: 'ms',
  'мс': 'ms',
  s: 's',
  sec: 's',
  'с': 's',
  'сек': 's',
};

/** Parse a duration input back to integer µs — BOTH formats (inputs contract):
 *  a bare number is µs ("60000000"), a suffixed value is a duration ("60 s",
 *  "60000 ms", "500 µs"; en + ru unit labels, comma decimals accepted).
 *  Unparseable → undefined. */
export function parseDuration(input: string): number | undefined {
  const m = /^\s*([+-]?\d+(?:[.,]\d+)?)\s*(.*?)\s*$/.exec(input);
  if (!m) return undefined;
  const suffix = m[2].toLowerCase().replace(/\.$/, '');
  const unit = PARSE_UNITS[suffix];
  if (unit === undefined) return undefined;
  const n = Number.parseFloat(m[1].replace(',', '.'));
  if (!Number.isFinite(n)) return undefined;
  return Math.round(n * (unit === 's' ? 1_000_000 : unit === 'ms' ? 1000 : 1));
}

/** Metric value for display: time metrics (µs, engine § 5.2) go through the
 *  virtual-time formatter, every other metric keeps fmtNum. */
export function fmtMetricValue(metric: string | undefined, value: number | undefined, locale: Locale): string {
  return isTimeMetric(metric) ? fmtDuration(value, locale) : fmtNum(value);
}

const COMPARATOR_KEYS: Record<string, MessageKey> = {
  '<=': 'comparator.<=',
  '>=': 'comparator.>=',
  '==': 'comparator.==',
};

/** Human comparator word ("at most" / "не более") — UI chrome via the i18n
 *  dictionary; an unknown operator renders as its raw id. */
export function comparatorText(comparator: string, locale: Locale): string {
  const key = COMPARATOR_KEYS[comparator];
  return key ? t(locale, key) : comparator;
}
