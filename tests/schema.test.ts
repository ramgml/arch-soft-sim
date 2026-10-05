/**
 * Schema tests — verify Zod schemas parse valid documents and reject invalid ones.
 */
import { describe, it, expect } from 'vitest';
import { ScenarioSchema } from '../src/schema/scenario.js';
import {
  PaletteSchema,
  TrackSchema,
  ExtensionPackSchema,
  BlockPresetSchema,
  ProfileSchema,
} from '../src/schema/manifests.js';

// ─── Valid Level scenario (§ 10 worked example) ─────────────────────────────

const VALID_LEVEL = {
  apiVersion: 'praxis/v1' as const,
  kind: 'Level' as const,
  metadata: {
    id: 'worker-pool',
    track: 'runtime',
    title: 'Worker pool',
    titleRu: 'Пул воркеров',
    mode: 'concurrency',
    difficulty: 2,
    version: 1,
  },
  blocks: [
    { id: 'src', type: 'source', label: 'Task source', x: 80, y: 160, params: { rate: 150, pattern: 'constant', burstSize: 10, taskCount: 1000 } },
    { id: 'q', type: 'queue', label: 'Ingress queue', x: 320, y: 160, params: { capacity: 256, overflow: 'block' } },
    { id: 'pool', type: 'worker-pool', label: 'Workers', x: 560, y: 160, params: { workers: '$workers', dist: 'constant', mean: '$mean', spread: 0 } },
    { id: 'out', type: 'sink', label: 'Done', x: 800, y: 160, params: {} },
  ],
  edges: [
    { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'q', port: 'in' }, delay: 0 },
    { id: 'e2', from: { block: 'q', port: 'out' }, to: { block: 'pool', port: 'in' }, delay: 0 },
    { id: 'e3', from: { block: 'pool', port: 'out' }, to: { block: 'out', port: 'in' }, delay: 0 },
  ],
  parameters: [
    { id: 'workers', label: 'Workers', type: 'int' as const, min: 1, max: 32, default: 4, step: 1 },
    { id: 'mean', label: 'Service time, µs', type: 'int' as const, min: 10000, max: 500000, default: 100000, step: 5000 },
  ],
  objective: [
    { kind: 'metric' as const, metric: { metric: 'completed_tasks', comparator: '>=' as const, threshold: 1000 } },
    { kind: 'metric' as const, metric: { metric: 'throughput', comparator: '>=' as const, threshold: 1000 } },
  ],
  until: 10000000,
  seed: 12345,
};

// ─── Valid SandboxScenario ──────────────────────────────────────────────────

const VALID_SANDBOX = {
  apiVersion: 'praxis/v1' as const,
  kind: 'SandboxScenario' as const,
  metadata: {
    id: 'my-sandbox',
    title: 'My Sandbox',
    mode: 'concurrency',
    difficulty: 1,
    version: 1,
  },
  blocks: [
    { id: 'src', type: 'source', x: 0, y: 0, params: {} },
    { id: 'sink', type: 'sink', x: 100, y: 0, params: {} },
  ],
  edges: [
    { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
  ],
  parameters: [],
  objective: [],
};

// ─── Scenario schema tests ──────────────────────────────────────────────────

describe('ScenarioSchema', () => {
  it('parses a valid Level', () => {
    const result = ScenarioSchema.safeParse(VALID_LEVEL);
    expect(result.success).toBe(true);
  });

  it('parses a valid SandboxScenario', () => {
    const result = ScenarioSchema.safeParse(VALID_SANDBOX);
    expect(result.success).toBe(true);
  });

  it('rejects missing apiVersion', () => {
    const result = ScenarioSchema.safeParse({ ...VALID_LEVEL, apiVersion: 'v2' });
    expect(result.success).toBe(false);
  });

  it('rejects invalid kind', () => {
    const result = ScenarioSchema.safeParse({ ...VALID_LEVEL, kind: 'InvalidKind' });
    expect(result.success).toBe(false);
  });

  it('rejects non-kebab-case block id', () => {
    const bad = { ...VALID_LEVEL, blocks: [{ ...VALID_LEVEL.blocks[0], id: 'Bad Id!' }] };
    const result = ScenarioSchema.safeParse(bad);
    expect(result.success).toBe(false);
  });

  it('rejects difficulty out of range', () => {
    const bad = {
      ...VALID_LEVEL,
      metadata: { ...VALID_LEVEL.metadata, difficulty: 6 },
    };
    const result = ScenarioSchema.safeParse(bad);
    expect(result.success).toBe(false);
  });

  it('rejects negative delay', () => {
    const bad = {
      ...VALID_LEVEL,
      edges: [{ ...VALID_LEVEL.edges[0], delay: -1 }],
    };
    const result = ScenarioSchema.safeParse(bad);
    expect(result.success).toBe(false);
  });

  it('defaults delay to 0', () => {
    const noDelay = { ...VALID_LEVEL.edges[0] };
    delete (noDelay as any).delay;
    const scenario = { ...VALID_LEVEL, edges: [noDelay] };
    const result = ScenarioSchema.safeParse(scenario);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.edges[0].delay).toBe(0);
    }
  });
});

// ─── Palette schema ─────────────────────────────────────────────────────────

describe('PaletteSchema', () => {
  it('parses a valid palette', () => {
    const palette = {
      apiVersion: 'praxis/v1' as const,
      kind: 'Palette' as const,
      metadata: { id: 'agent-lab/llm-entities', title: 'LLM entities', version: 1 },
      blocks: ['agent-lab/agent', 'agent-lab/tool-call'],
    };
    expect(PaletteSchema.safeParse(palette).success).toBe(true);
  });

  it('rejects empty blocks', () => {
    const palette = {
      apiVersion: 'praxis/v1' as const,
      kind: 'Palette' as const,
      metadata: { id: 'test', title: 'Test', version: 1 },
      blocks: [],
    };
    expect(PaletteSchema.safeParse(palette).success).toBe(false);
  });
});

// ─── Track schema ───────────────────────────────────────────────────────────

describe('TrackSchema', () => {
  it('parses the runtime track manifest', () => {
    const track = {
      apiVersion: 'praxis/v1' as const,
      kind: 'Track' as const,
      metadata: { id: 'runtime', title: 'Concurrency & Async', titleRu: 'Многопоточность и асинхронность', version: 1, requiresEngine: '>=1' },
      modes: ['concurrency', 'async', 'queues'],
      levels: ['sequential-processing', 'worker-pool', 'races-and-locks', 'queues-backpressure', 'event-loop', 'deadlock-starvation', 'timeouts-retries-dlq'],
      terms: ['execution-unit', 'queue', 'channel', 'mutex', 'atomic', 'wait-select', 'timeout', 'backoff-retry', 'event-loop', 'future', 'backpressure'],
      metrics: [],
      visualizers: [],
    };
    expect(TrackSchema.safeParse(track).success).toBe(true);
  });
});

// ─── ExtensionPack schema ───────────────────────────────────────────────────

describe('ExtensionPackSchema', () => {
  it('parses a valid pack manifest', () => {
    const pack = {
      apiVersion: 'praxis/v1' as const,
      kind: 'ExtensionPack' as const,
      metadata: { id: 'agent-lab', title: 'Agent Lab', version: 1, requiresEngine: '>=1' },
      provides: {
        primitives: ['agent-lab/agent'],
        metrics: ['agent-lab/token-cost'],
      },
    };
    expect(ExtensionPackSchema.safeParse(pack).success).toBe(true);
  });
});

// ─── BlockPreset schema ─────────────────────────────────────────────────────

describe('BlockPresetSchema', () => {
  it('parses a valid preset', () => {
    const preset = {
      apiVersion: 'praxis/v1' as const,
      kind: 'BlockPreset' as const,
      metadata: { id: 'tiny-queue', title: 'Tiny queue (16)' },
      block: { type: 'queue', label: 'Tiny queue', params: { capacity: 16, overflow: 'drop-tail' } },
    };
    expect(BlockPresetSchema.safeParse(preset).success).toBe(true);
  });
});

// ─── Profile schema ─────────────────────────────────────────────────────────

describe('ProfileSchema', () => {
  it('parses a valid profile', () => {
    const profile = {
      profile: 'go' as const,
      locale: 'en',
      terms: {
        'execution-unit': { term: 'goroutine', hint: 'lightweight' },
        queue: { term: 'buffered channel', hint: 'bounded' },
      },
    };
    expect(ProfileSchema.safeParse(profile).success).toBe(true);
  });
});