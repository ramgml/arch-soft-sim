/**
 * e2e: mode switcher — switching the mode changes the canvas palette and its
 * defaults without a reload; the serialized YAML carries the mode field
 * (scope items 3–4: data-model § 2 `metadata.mode`, § 6 track → modes).
 */
import { describe, it, expect } from 'vitest';
import * as yaml from 'js-yaml';
import { EditorSession, ScenarioSchema, applyModeDefaults } from '../src/index.js';
import type { Scenario } from '../src/index.js';

function makeLevel(): Scenario {
  return ScenarioSchema.parse({
    apiVersion: 'praxis/v1',
    kind: 'Level',
    metadata: {
      id: 'mode-switch',
      track: 'runtime',
      title: 'Mode switch',
      mode: 'concurrency',
      difficulty: 1,
      version: 1,
    },
    blocks: [
      { id: 'src', type: 'source', x: 80, y: 160 },
      { id: 'm', type: 'mutex', x: 320, y: 160 },
      { id: 'out', type: 'sink', x: 560, y: 160 },
    ],
    edges: [
      { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'm', port: 'in' } },
      { id: 'e2', from: { block: 'm', port: 'out' }, to: { block: 'out', port: 'in' } },
    ],
    parameters: [],
    objective: [
      { kind: 'metric', metric: { metric: 'throughput', comparator: '>=', threshold: 1 } },
    ],
  });
}

describe('e2e: mode switcher', () => {
  it('switching mode changes the canvas palette without a reload', () => {
    const session = new EditorSession(makeLevel());
    const before = session.getPalette();

    // concurrency palette: no async-category blocks
    expect(before.map((p) => p.type)).toContain('mutex');
    expect(before.map((p) => p.type)).not.toContain('event-loop');
    expect(session.paletteDefaults('mutex')).toEqual({ holdTime: 50000, fairness: 'fifo' });

    // switch mode on the same session (no reload): palette and defaults follow
    session.setMode('async');
    const after = session.getPalette();

    expect(session.getMode()).toBe('async');
    expect(after.map((p) => p.type)).toContain('event-loop');
    expect(session.paletteDefaults('event-loop')).toEqual({
      sliceLimit: 4000,
      lagWarning: 50000,
    });

    session.setMode('queues');
    const queues = session.getPalette();
    expect(queues.map((p) => p.type)).not.toContain('event-loop');
    expect(queues.map((p) => p.type)).toContain('queue');
    expect(session.paletteDefaults('queue')).toEqual({ capacity: 64, overflow: 'block' });
  });

  it('the mode is inherited from the track: switcher offers only track modes', () => {
    const session = new EditorSession(makeLevel());
    expect(session.allowedModes()).toEqual(['concurrency', 'async', 'queues']);
    expect(() => session.setMode('ddd')).toThrow(/not allowed/);
    expect(session.getMode()).toBe('concurrency');
  });

  it('serialized YAML carries the mode field', () => {
    const session = new EditorSession(makeLevel());
    session.setMode('queues');

    const text = session.toYaml();
    expect(text).toMatch(/mode: queues/);

    const parsed = yaml.load(text) as { metadata: { mode: string } };
    expect(parsed.metadata.mode).toBe('queues');

    // round-trip: the reloaded scenario still fixes the mode
    const reloaded = ScenarioSchema.parse(parsed);
    expect(reloaded.metadata.mode).toBe('queues');
  });

  it('engine honors mode defaults for the serialized scenario', () => {
    const session = new EditorSession(makeLevel());
    session.setMode('async');
    const resolved = applyModeDefaults(ScenarioSchema.parse(yaml.load(session.toYaml())));

    expect(resolved.metadata.mode).toBe('async');
    expect(resolved.blocks[1].params).toEqual({ holdTime: 50000, fairness: 'fifo' });
  });
});
