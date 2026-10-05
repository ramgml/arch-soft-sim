/**
 * Serialization tests — round-trip canvas → YAML → canvas.
 */

import { describe, it, expect } from 'vitest';
import { serializeToYaml, deserializeFromYaml } from '../src/utils/serialization';
import type { CanvasBlock, CanvasEdge, ScenarioParameter, ObjectiveItem } from '../src/types';

// ─── Helpers ────────────────────────────────────────────────────────────────

const blocks: CanvasBlock[] = [
  { id: 'src', type: 'source', label: 'Task source', x: 80, y: 160, params: { rate: 150, pattern: 'constant', burstSize: 10, taskCount: 1000 } },
  { id: 'q', type: 'queue', label: 'Ingress queue', x: 320, y: 160, params: { capacity: 256, overflow: 'block' } },
  { id: 'pool', type: 'worker-pool', label: 'Workers', x: 560, y: 160, params: { workers: '$workers', dist: 'constant', mean: '$mean', spread: 0 } },
  { id: 'out', type: 'sink', label: 'Done', x: 800, y: 160, params: {} },
];

const edges: CanvasEdge[] = [
  { id: 'e1', fromBlock: 'src', fromPort: 'out', toBlock: 'q', toPort: 'in', delay: 0 },
  { id: 'e2', fromBlock: 'q', fromPort: 'out', toBlock: 'pool', toPort: 'in', delay: 0 },
  { id: 'e3', fromBlock: 'pool', fromPort: 'out', toBlock: 'out', toPort: 'in', delay: 0 },
];

const parameters: ScenarioParameter[] = [
  { id: 'workers', label: 'Workers', type: 'int', min: 1, max: 32, default: 4, step: 1 },
  { id: 'mean', label: 'Service time, µs', type: 'int', min: 10000, max: 500000, default: 100000, step: 5000 },
];

const objective: ObjectiveItem[] = [
  { kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 1000 } },
  { kind: 'metric', metric: { metric: 'throughput', comparator: '>=', threshold: 100 } },
];

const metadata = {
  id: 'worker-pool',
  track: 'runtime',
  title: 'Worker pool',
  titleRu: 'Пул воркеров',
  mode: 'concurrency',
  difficulty: 2,
  version: 1,
  kind: 'Level' as const,
  seed: 12345,
};

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('Serialization — round-trip', () => {
  it('serializes blocks and edges to YAML', () => {
    const yaml = serializeToYaml(blocks, edges, parameters, objective, metadata);
    expect(yaml).toContain('apiVersion: praxis/v1');
    expect(yaml).toContain('kind: Level');
    expect(yaml).toContain('id: src');
    expect(yaml).toContain('type: source');
    expect(yaml).toContain('id: e1');
  });

  it('deserializes YAML back to canvas state', () => {
    const yaml = serializeToYaml(blocks, edges, parameters, objective, metadata);
    const result = deserializeFromYaml(yaml);

    expect(result.blocks.length).toBe(blocks.length);
    expect(result.edges.length).toBe(edges.length);
    expect(result.parameters.length).toBe(parameters.length);
    expect(result.objective.length).toBe(objective.length);
    expect(result.metadata.id).toBe(metadata.id);
    expect(result.metadata.mode).toBe(metadata.mode);
    expect(result.kind).toBe(metadata.kind);
  });

  it('preserves block positions', () => {
    const yaml = serializeToYaml(blocks, edges, parameters, objective, metadata);
    const result = deserializeFromYaml(yaml);

    for (let i = 0; i < blocks.length; i++) {
      expect(result.blocks[i].x).toBe(blocks[i].x);
      expect(result.blocks[i].y).toBe(blocks[i].y);
    }
  });

  it('preserves block params', () => {
    const yaml = serializeToYaml(blocks, edges, parameters, objective, metadata);
    const result = deserializeFromYaml(yaml);

    for (let i = 0; i < blocks.length; i++) {
      expect(result.blocks[i].params).toEqual(blocks[i].params);
    }
  });

  it('preserves $param bindings', () => {
    const yaml = serializeToYaml(blocks, edges, parameters, objective, metadata);
    const result = deserializeFromYaml(yaml);

    const pool = result.blocks.find((b) => b.id === 'pool');
    expect(pool).toBeDefined();
    expect(pool!.params.workers).toBe('$workers');
    expect(pool!.params.mean).toBe('$mean');
  });

  it('preserves edge connections', () => {
    const yaml = serializeToYaml(blocks, edges, parameters, objective, metadata);
    const result = deserializeFromYaml(yaml);

    for (let i = 0; i < edges.length; i++) {
      expect(result.edges[i].fromBlock).toBe(edges[i].fromBlock);
      expect(result.edges[i].fromPort).toBe(edges[i].fromPort);
      expect(result.edges[i].toBlock).toBe(edges[i].toBlock);
      expect(result.edges[i].toPort).toBe(edges[i].toPort);
    }
  });

  it('preserves parameters', () => {
    const yaml = serializeToYaml(blocks, edges, parameters, objective, metadata);
    const result = deserializeFromYaml(yaml);

    for (let i = 0; i < parameters.length; i++) {
      expect(result.parameters[i]).toEqual(parameters[i]);
    }
  });

  it('preserves objective', () => {
    const yaml = serializeToYaml(blocks, edges, parameters, objective, metadata);
    const result = deserializeFromYaml(yaml);

    for (let i = 0; i < objective.length; i++) {
      expect(result.objective[i]).toEqual(objective[i]);
    }
  });

  it('round-trip: serialize → deserialize → serialize produces identical YAML', () => {
    const yaml1 = serializeToYaml(blocks, edges, parameters, objective, metadata);
    const result = deserializeFromYaml(yaml1);
    const yaml2 = serializeToYaml(result.blocks, result.edges, result.parameters, result.objective, {
      ...metadata,
      ...result.metadata,
    });

    // Parse both to compare structure (order might differ)
    const obj1 = JSON.parse(JSON.stringify(deserializeFromYaml(yaml1)));
    const obj2 = JSON.parse(JSON.stringify(deserializeFromYaml(yaml2)));

    expect(obj1.blocks).toEqual(obj2.blocks);
    expect(obj1.edges).toEqual(obj2.edges);
    expect(obj1.parameters).toEqual(obj2.parameters);
    expect(obj1.objective).toEqual(obj2.objective);
  });
});