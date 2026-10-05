// Number formatting: integers as-is, everything else with 2 decimals.
export function fmtNum(v: number | undefined): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  if (!Number.isFinite(v)) return String(v);
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(2);
}

export const COMPARATOR_TEXT: Record<string, string> = {
  '<=': 'at most',
  '>=': 'at least',
  '==': 'equal to',
};
