/**
 * Dump utilities — serialize typed objects back to plain data for round-trip testing.
 *
 * Round-trip: load(dump(load(file))) should be structurally identical.
 * We strip defaults and normalize to plain objects.
 */
import * as yaml from 'js-yaml';
import type { Scenario } from './schema/scenario.js';

/**
 * Dump a Scenario to a plain object (JSON-serializable).
 * Preserves all fields as-is; the purpose is structural identity,
 * not format normalization.
 */
export function dumpScenario(scenario: Scenario): Record<string, unknown> {
  return JSON.parse(JSON.stringify(scenario));
}

/**
 * Serialize a Scenario to praxis/v1 YAML. The output carries every field
 * of the snapshot, including `metadata.mode` (data-model § 2).
 */
export function dumpScenarioYaml(scenario: Scenario): string {
  return yaml.dump(dumpScenario(scenario));
}

/**
 * Deep structural comparison of two plain objects.
 * Returns true if they are structurally identical (same keys, same values).
 */
export function structuralEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a !== typeof b) return false;

  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => structuralEqual(item, b[i]));
  }

  if (typeof a === 'object') {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA).sort();
    const keysB = Object.keys(objB).sort();
    if (keysA.length !== keysB.length) return false;
    if (!keysA.every((k, i) => k === keysB[i])) return false;
    return keysA.every((k) => structuralEqual(objA[k], objB[k]));
  }

  return false;
}