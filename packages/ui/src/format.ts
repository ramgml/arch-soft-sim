// Number formatting: integers as-is, everything else with 2 decimals.
import type { Locale, MessageKey } from './i18n';
import { t } from './i18n';

export function fmtNum(v: number | undefined): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  if (!Number.isFinite(v)) return String(v);
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(2);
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
