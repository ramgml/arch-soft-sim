// Validation error model: DoD of T404 — invalid documents are reported as
// `{path, rule}` with machine-readable rule codes. Rules grounded in
// docs/data-model.md § 6 (+ § 4 port conventions, § 2/§ 5 field rules).

/** Severity of a finding. `error` → the document is invalid (§ 6); `warning` → informational. */
export type Severity = 'error' | 'warning';

/**
 * Rule codes.
 *
 * `schema` — structural violation (zod), § 2/§ 5/§ 8/§ 9/§ 12 shapes.
 * `yaml` — document does not parse (reported with line/col).
 * `share` — URL-fragment payload does not decode (architecture § 6 share codec).
 * `pack-read` — an uploaded pack file could not be read (a corrupt `.tgz`, a missing
 *   `DecompressionStream`, an unreadable `File`) — the import pipeline surfaces it
 *   as a finding instead of dying in the console.
 * `id-uniqueness` — § 6 rule 1.
 * `edge-endpoints` — § 6 rule 2: edge references existing blocks and declared ports; target port is `in` (§ 4).
 * `port-arity` — § 4/§ 6 rule 2: out has exactly one outgoing edge (load-balancer ≥ 2); fail/miss/dlq ≤ 1.
 * `param-range` — § 6 rule 3: value within catalog range after $param resolution.
 * `param-binding` — § 5/§ 6 rule 3: `$param` references a declared parameter of a compatible type/range.
 * `param-decl` — § 6 rule 3: parameter declarations consistent (min ≤ max, default within bounds).
 * `objective-required` — § 6 rule 4: Level requires non-empty objective.
 * `track-resolvable` — § 6 rule 5: metadata.track resolves to a loaded Track.
 * `mode-allowed` — § 6 rule 5: mode is one of the track's modes.
 * `block-type-allowed` — § 6 rule 5/6: block type allowed for the mode / track palettes.
 * `fault-target` — § 6: faults[].target references an existing block (action list is closed at schema level).
 * `toggle-target` — § 6 rule 7: a toggle patch targets ids of the base snapshot; a new
 *   block upsert declares type/x/y; patch and removal lists are disjoint.
 * `deadline-required` — § 2: deadline REQUIRED when `until: "completion"` (engine § 6.1).
 * `cycle-without-buffer` — WARNING (not § 6): a directed cycle with no `queue`/`channel` block.
 *   Deliberately non-invalidating: engine § 4.6/§ 7 treat wait-for cycles as a runtime
 *   outcome (status `deadlock`) and MUST NOT avoid them; levels.md R6 (deadlock-starvation)
 *   authors exactly such a static mutex cycle. Escalated to the task reviewer.
 */
export type RuleCode =
  | 'schema'
  | 'yaml'
  | 'share'
  | 'pack-read'
  | 'id-uniqueness'
  | 'edge-endpoints'
  | 'port-arity'
  | 'param-range'
  | 'param-binding'
  | 'param-decl'
  | 'objective-required'
  | 'track-resolvable'
  | 'mode-allowed'
  | 'block-type-allowed'
  | 'fault-target'
  | 'toggle-target'
  | 'deadline-required'
  | 'cycle-without-buffer';

/** JSON-path-ish location, e.g. `blocks[2].params.workers` or `edges[0].from.port`. */
export interface Finding {
  path: string;
  rule: RuleCode;
  message: string;
  severity: Severity;
  /** 1-based source position, present when the finding came from a YAML source document. */
  line?: number;
  col?: number;
}

export function finding(path: string, rule: RuleCode, message: string, severity: Severity = 'error'): Finding {
  return severity === 'error' ? { path, rule, message, severity } : { path, rule, message, severity: 'warning' };
}

/** Result of validating one document. */
export interface ValidationResult {
  ok: boolean;
  errors: Finding[];
  warnings: Finding[];
}

export function result(findings: Finding[]): ValidationResult {
  const errors = findings.filter((f) => f.severity === 'error');
  const warnings = findings.filter((f) => f.severity === 'warning');
  return { ok: errors.length === 0, errors, warnings };
}
