// Sandbox — empty scenario constructed in code (data-model § 11: no `track`
// field) and localStorage persistence (autosave on every mutation).
import type { SandboxScenario } from '@praxis/schema';

export const SANDBOX_KEY = 'praxis.sandbox.v1';
export const SANDBOX_DEFAULT_SEED = 12345;

export function emptySandbox(): SandboxScenario {
  return {
    apiVersion: 'praxis/v1',
    kind: 'SandboxScenario',
    metadata: {
      id: 'sandbox',
      title: 'Sandbox',
      titleRu: 'Песочница',
      mode: 'concurrency',
      difficulty: 1,
      version: 1,
    },
    blocks: [],
    edges: [],
    parameters: [],
    objective: [],
    faults: [],
  };
}
