// Content loading — YAML text → typed documents with positional errors.
// Pipeline: parse (yaml) → schema (zod) → graph rules (validate.ts § 6).
// Findings carry `{path, rule, line?, col?}`; a document with errors is rejected.

import { parseDocument, YAMLParseError } from 'yaml';
import { z } from 'zod';
import { Finding, ValidationResult, finding, result } from './errors.js';
import { PositionMap, buildPositionMap, formatPath, lookupPosition, offsetToPosition, computeLineStarts } from './positions.js';
import { LanguageProfile, languageProfileSchema } from './manifests.js';
import { Scenario, scenarioSchema } from './scenario.js';
import { ValidationContext, validateScenario, coreContext } from './validate.js';

function issueFindings(error: z.ZodError, positions: PositionMap): Finding[] {
  return error.issues.map((issue): Finding => {
    const segments: (string | number)[] = issue.path.map((s) => (typeof s === 'number' ? s : String(s)));
    const path = formatPath(segments);
    const pos = lookupPosition(positions, segments);
    const base = finding(path.length > 0 ? path : '$', 'schema', issue.message);
    return pos ? { ...base, line: pos.line, col: pos.col } : base;
  });
}

/**
 * Parses and validates a `praxis/v1` scenario document (§ 2/§ 11).
 * `ctx` defaults to the three core tracks; content loaders pass a wider registry.
 */
export function loadScenarioText(source: string, ctx: ValidationContext = coreContext()): ValidationResult & { scenario?: Scenario } {
  const doc = parseDocument(source, { keepSourceTokens: true });
  if (doc.errors.length > 0) {
    const errors: Finding[] = doc.errors.map((e: YAMLParseError): Finding => {
      const pos = offsetToPosition(computeLineStarts(source), e.pos?.[0] ?? 0);
      return { path: '$', rule: 'yaml', message: e.message, severity: 'error', line: pos.line, col: pos.col };
    });
    return { ...result(errors), errors };
  }
  const positions = buildPositionMap(doc.contents, source);
  const parsed = scenarioSchema.safeParse(doc.toJS());
  if (!parsed.success) {
    return result(issueFindings(parsed.error, positions));
  }
  const findings = validateScenario(parsed.data, ctx);
  return { ...result(findings), scenario: parsed.data };
}

/** Validates an already-typed scenario (no source → no positions). */
export function validate(scenario: Scenario, ctx: ValidationContext = coreContext()): ValidationResult {
  return result(validateScenario(scenario, ctx));
}

/**
 * § 9 language profile. `requiredTerms` (core profiles: the 18 core keys) are
 * enforced here because the requirement is contextual, not structural.
 */
export function loadProfileText(source: string, requiredTerms: readonly string[] = []): ValidationResult & { profile?: LanguageProfile } {
  const doc = parseDocument(source);
  if (doc.errors.length > 0) {
    const errors: Finding[] = doc.errors.map((e: YAMLParseError): Finding => {
      const pos = offsetToPosition(computeLineStarts(source), e.pos?.[0] ?? 0);
      return { path: '$', rule: 'yaml', message: e.message, severity: 'error', line: pos.line, col: pos.col };
    });
    return { ...result(errors), errors };
  }
  const positions = buildPositionMap(doc.contents, source);
  const parsed = languageProfileSchema.safeParse(doc.toJS());
  if (!parsed.success) {
    return { ...result(issueFindings(parsed.error, positions)), profile: undefined };
  }
  const profile = parsed.data;
  const findings: Finding[] = [];
  for (const key of requiredTerms) {
    if (!profile.terms[key]) {
      findings.push(finding('terms', 'schema', `profile "${profile.profile}" is missing required term "${key}"`));
    }
  }
  return { ...result(findings), profile };
}
