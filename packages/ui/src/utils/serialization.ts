/**
 * Serialization utilities — canvas state ↔ Scenario YAML.
 *
 * Round-trip: serialize → YAML → deserialize → serialize should produce identical structure.
 */

import * as yaml from 'js-yaml';
import { v4 as uuidv4 } from 'uuid';
import type { CanvasBlock, CanvasEdge, ScenarioParameter, ObjectiveItem } from '../types';

export interface ScenarioData {
  apiVersion: 'praxis/v1';
  kind: 'Level' | 'SandboxScenario';
  metadata: {
    id: string;
    track?: string;
    title: string;
    titleRu?: string;
    mode: string;
    difficulty: number;
    version: number;
  };
  blocks: Array<{
    id: string;
    type: string;
    label?: string;
    x: number;
    y: number;
    params: Record<string, number | boolean | string>;
  }>;
  edges: Array<{
    id: string;
    from: { block: string; port: string };
    to: { block: string; port: string };
    delay: number;
  }>;
  parameters: ScenarioParameter[];
  objective: ObjectiveItem[];
  seed?: number;
  until?: number | 'completion';
  deadline?: number;
}

/**
 * Serialize canvas state to Scenario YAML string.
 */
export function serializeToYaml(
  blocks: CanvasBlock[],
  edges: CanvasEdge[],
  parameters: ScenarioParameter[],
  objective: ObjectiveItem[],
  metadata: {
    id: string;
    track?: string;
    title: string;
    titleRu?: string;
    mode: string;
    difficulty: number;
    version: number;
    kind: 'Level' | 'SandboxScenario';
    seed?: number;
    until?: number | 'completion';
    deadline?: number;
  }
): string {
  const scenario: ScenarioData = {
    apiVersion: 'praxis/v1',
    kind: metadata.kind,
    metadata: {
      id: metadata.id,
      track: metadata.track,
      title: metadata.title,
      titleRu: metadata.titleRu,
      mode: metadata.mode,
      difficulty: metadata.difficulty,
      version: metadata.version,
    },
    blocks: blocks.map((b) => ({
      id: b.id,
      type: b.type,
      label: b.label || undefined,
      x: Math.round(b.x),
      y: Math.round(b.y),
      params: b.params,
    })),
    edges: edges.map((e) => ({
      id: e.id,
      from: { block: e.fromBlock, port: e.fromPort },
      to: { block: e.toBlock, port: e.toPort },
      delay: e.delay,
    })),
    parameters,
    objective,
    seed: metadata.seed,
    until: metadata.until,
    deadline: metadata.deadline,
  };

  return yaml.dump(scenario, {
    indent: 2,
    lineWidth: 120,
    noRefs: true,
    sortKeys: false,
  });
}

/**
 * Deserialize YAML string to canvas state.
 */
export function deserializeFromYaml(yamlStr: string): {
  blocks: CanvasBlock[];
  edges: CanvasEdge[];
  parameters: ScenarioParameter[];
  objective: ObjectiveItem[];
  metadata: ScenarioData['metadata'];
  kind: 'Level' | 'SandboxScenario';
} {
  const data = yaml.load(yamlStr) as ScenarioData;

  const blocks: CanvasBlock[] = data.blocks.map((b) => ({
    id: b.id,
    type: b.type,
    label: b.label || b.type,
    x: b.x,
    y: b.y,
    params: b.params || {},
  }));

  const edges: CanvasEdge[] = data.edges.map((e) => ({
    id: e.id,
    fromBlock: e.from.block,
    fromPort: e.from.port as CanvasEdge['fromPort'],
    toBlock: e.to.block,
    toPort: e.to.port as CanvasEdge['toPort'],
    delay: e.delay || 0,
  }));

  return {
    blocks,
    edges,
    parameters: data.parameters || [],
    objective: data.objective || [],
    metadata: data.metadata,
    kind: data.kind,
  };
}

/**
 * Generate a unique block id.
 */
export function generateBlockId(type: string, existingIds: Set<string>): string {
  const base = type.replace(/[^a-z0-9]/g, '-');
  let id = base;
  let counter = 1;
  while (existingIds.has(id)) {
    id = `${base}-${counter}`;
    counter++;
  }
  return id;
}

/**
 * Generate a unique edge id.
 */
export function generateEdgeId(existingIds: Set<string>): string {
  let id: string;
  do {
    id = `e-${uuidv4().slice(0, 8)}`;
  } while (existingIds.has(id));
  return id;
}

/**
 * Create default params for a block type.
 */
export function createDefaultParams(
  paramSpecs: Record<string, { type: string; default: number | boolean | string }>
): Record<string, number | boolean | string> {
  const params: Record<string, number | boolean | string> = {};
  for (const [key, spec] of Object.entries(paramSpecs)) {
    params[key] = spec.default;
  }
  return params;
}