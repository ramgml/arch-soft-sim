// UI visualizers (engine § 9) — chunk loading by dynamic import(), registration
// under `<packId>/<vizId>`, and the track → active views resolution. The DOM
// side (mount + event feed) is covered by e2e/pack-npm.spec.ts in the browser.

import { describe, expect, it } from 'vitest';
import { activeVisualizerIds, getVisualizer, loadVisualizerModule, packIdOfVisualizer, registerVisualizer, resetVisualizers } from '../src/visualizers';
import { CONTENT } from '../src/content';

const SOURCE = `
export default {
  id: 'demo',
  title: 'Demo view',
  mount(host, api) {
    return { onEvent(event) { host.textContent = String(event.seq); } };
  },
};
`;

describe('loadVisualizerModule (dynamic import of a UI ESM chunk)', () => {
  it('imports a self-contained chunk and reads its shape', async () => {
    const mod = await loadVisualizerModule(SOURCE);
    expect(mod.id).toBe('demo');
    expect(mod.title).toBe('Demo view');
    expect(typeof mod.mount).toBe('function');
  });

  it('rejects a chunk without a default { mount(host, api) } export', async () => {
    await expect(loadVisualizerModule('export default 1;')).rejects.toThrow(/mount/);
    await expect(loadVisualizerModule('export const x = 1;')).rejects.toThrow(/mount/);
  });
});

describe('registry (`<packId>/<vizId>`, engine § 9)', () => {
  it('registers a chunk once and hands back the same module', async () => {
    resetVisualizers();
    const first = await registerVisualizer('unit-pack/demo', SOURCE);
    const second = await registerVisualizer('unit-pack/demo', 'export default { mount() {} };');
    expect(second).toBe(first);
    expect(getVisualizer('unit-pack/demo')).toBe(first);
    expect(packIdOfVisualizer('unit-pack/demo')).toBe('unit-pack');
    resetVisualizers();
    expect(getVisualizer('unit-pack/demo')).toBeUndefined();
  });
});

describe('activeVisualizerIds (§ 12 track.visualizers)', () => {
  it('lists the track views that the loaded content ships', () => {
    const level = CONTENT.levels.get('agent-lab/agent-basics');
    expect(level).toBeDefined();
    expect(activeVisualizerIds(level ?? null)).toEqual(['agent-lab/graph-view']);
  });

  it('is empty without a track (sandbox) or without a loaded chunk', () => {
    expect(activeVisualizerIds(null)).toEqual([]);
    const sandbox = structuredClone(CONTENT.levels.get('agent-lab/agent-basics')!);
    delete (sandbox.metadata as { track?: string }).track;
    expect(activeVisualizerIds(sandbox)).toEqual([]);
  });
});
