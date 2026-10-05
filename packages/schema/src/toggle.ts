// Level toggles — docs/data-model.md § 2 «Level toggles»: a toggle is a patch
// over the base snapshot (the level as authored) and applying it yields an
// ALTERNATIVE SNAPSHOT — a complete standalone scenario, not a runtime mode.
// `applyToggle` is pure and idempotent (`apply(apply(base, t), t) ===
// apply(base, t)`) and touches only the listed blocks/edges: ids absent from
// the patch come out byte-identical. Applying materializes the snapshot: the
// variant carries `toggles: []` (variants are named only in the base document),
// so it passes § 6 Validation in full and is shareable/replayable per engine
// DET-4. Removals win over upserts on a colliding id (§ 6 rule 7 makes the
// collision invalid anyway); an upsert of a NEW block id without `type` is
// skipped (rule 7 requires `type`/`x`/`y` — apply is defined for valid patches).

import { LevelToggle, Scenario, ScenarioBlock, ScenarioEdge, ToggleBlockUpsert } from './scenario.js';

function patchBlock(base: ScenarioBlock, p: ToggleBlockUpsert): ScenarioBlock {
  return {
    ...structuredClone(base),
    ...(p.type !== undefined ? { type: p.type } : {}),
    ...(p.label !== undefined ? { label: p.label } : {}),
    ...(p.params !== undefined ? { params: structuredClone(p.params) } : {}),
    ...(p.x !== undefined ? { x: p.x } : {}),
    ...(p.y !== undefined ? { y: p.y } : {}),
  };
}

function newBlock(p: ToggleBlockUpsert): ScenarioBlock {
  const block: ScenarioBlock = {
    id: p.id,
    type: p.type!,
    x: p.x ?? 0,
    y: p.y ?? 0,
    params: structuredClone(p.params ?? {}),
  };
  if (p.label !== undefined) block.label = p.label;
  return block;
}

/**
 * Applies `toggle` to `scenario` (the base snapshot) and returns the variant
 * snapshot — materialized: `toggles` is emptied (§ Level toggles).
 * `metadata`, `parameters`, `objective`, `seed`, `until`, `deadline` and
 * `faults` are never patched.
 */
export function applyToggle<T extends Scenario>(scenario: T, toggle: LevelToggle): T {
  const removedBlocks = new Set(toggle.removeBlocks);
  const removedEdges = new Set(toggle.removeEdges);
  const blockPatches = new Map(toggle.blocks.map((p) => [p.id, p]));
  const edgePatches = new Map(toggle.edges.map((e) => [e.id, e]));
  const baseBlockIds = new Set(scenario.blocks.map((b) => b.id));
  const baseEdgeIds = new Set(scenario.edges.map((e) => e.id));

  const blocks: ScenarioBlock[] = [];
  for (const b of scenario.blocks) {
    if (removedBlocks.has(b.id)) continue;
    const p = blockPatches.get(b.id);
    blocks.push(p ? patchBlock(b, p) : structuredClone(b));
  }
  for (const p of toggle.blocks) {
    // appended exactly once, in `blocks` order; patches of existing blocks and
    // removals are already handled above
    if (baseBlockIds.has(p.id) || removedBlocks.has(p.id) || p.type === undefined) continue;
    baseBlockIds.add(p.id);
    blocks.push(newBlock(p));
  }

  const edges: ScenarioEdge[] = [];
  for (const e of scenario.edges) {
    if (removedEdges.has(e.id)) continue;
    const p = edgePatches.get(e.id);
    edges.push(structuredClone(p ?? e)); // upsert: replaced IN PLACE (declaration order preserved)
  }
  for (const p of toggle.edges) {
    // appended exactly once, in `edges` order; replaced-in-place ids are done
    if (baseEdgeIds.has(p.id) || removedEdges.has(p.id)) continue;
    baseEdgeIds.add(p.id);
    edges.push(structuredClone(p));
  }

  const next = { ...structuredClone(scenario), blocks, edges } as Scenario;
  if ('toggles' in next) next.toggles = [];
  return next as T;
}
