/**
 * Canvas store — Zustand state management for the Praxis canvas.
 *
 * Manages blocks, edges, selection, validation, and serialization.
 */

import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';
import type {
  CanvasBlock,
  CanvasEdge,
  ScenarioParameter,
  ObjectiveItem,
  ValidationIssue,
  ConnectionAttempt,
  Port,
} from '../types';
import { getBlockEntry, getBlocksForMode } from '../utils/blockCatalog';
import { isValidConnection, validatePortArity } from '../utils/portValidation';
import { generateBlockId, generateEdgeId, createDefaultParams, serializeToYaml, deserializeFromYaml } from '../utils/serialization';

interface CanvasState {
  // Canvas data
  blocks: CanvasBlock[];
  edges: CanvasEdge[];
  parameters: ScenarioParameter[];
  objective: ObjectiveItem[];

  // UI state
  selectedBlockId: string | null;
  selectedEdgeId: string | null;
  activeMode: string;
  zoom: number;
  panX: number;
  panY: number;

  // Validation
  validationIssues: ValidationIssue[];

  // Metadata
  scenarioId: string;
  scenarioTitle: string;
  scenarioTitleRu: string;
  scenarioKind: 'Level' | 'SandboxScenario';
  scenarioTrack: string;
  scenarioDifficulty: number;
  scenarioVersion: number;
  scenarioSeed: number | undefined;

  // Actions
  addBlock: (type: string, x: number, y: number) => void;
  removeBlock: (blockId: string) => void;
  duplicateBlock: (blockId: string) => void;
  updateBlockPosition: (blockId: string, x: number, y: number) => void;
  updateBlockParams: (blockId: string, params: Record<string, number | boolean | string>) => void;
  updateBlockLabel: (blockId: string, label: string) => void;

  addEdge: (fromBlock: string, fromPort: Port, toBlock: string, toPort: Port) => boolean;
  removeEdge: (edgeId: string) => void;

  selectBlock: (blockId: string | null) => void;
  selectEdge: (edgeId: string | null) => void;
  clearSelection: () => void;

  setMode: (mode: string) => void;
  setZoom: (zoom: number) => void;
  setPan: (x: number, y: number) => void;

  updateParameter: (index: number, param: ScenarioParameter) => void;
  addParameter: (param: ScenarioParameter) => void;
  removeParameter: (index: number) => void;

  updateObjective: (index: number, item: ObjectiveItem) => void;
  addObjective: (item: ObjectiveItem) => void;
  removeObjective: (index: number) => void;

  validate: () => void;

  exportYaml: () => string;
  importYaml: (yamlStr: string) => void;

  getBlockById: (id: string) => CanvasBlock | undefined;
  getEdgesByBlock: (blockId: string) => CanvasEdge[];

  // Metadata setters
  setScenarioId: (id: string) => void;
  setScenarioTitle: (title: string) => void;
  setScenarioTitleRu: (title: string) => void;
  setScenarioKind: (kind: 'Level' | 'SandboxScenario') => void;
  setScenarioTrack: (track: string) => void;
  setScenarioDifficulty: (difficulty: number) => void;
  setScenarioVersion: (version: number) => void;
  setScenarioSeed: (seed: number | undefined) => void;
}

export const useCanvasStore = create<CanvasState>((set, get) => ({
  // Initial state
  blocks: [],
  edges: [],
  parameters: [],
  objective: [],
  selectedBlockId: null,
  selectedEdgeId: null,
  activeMode: 'concurrency',
  zoom: 1,
  panX: 0,
  panY: 0,
  validationIssues: [],
  scenarioId: 'new-scenario',
  scenarioTitle: 'New Scenario',
  scenarioTitleRu: '',
  scenarioKind: 'Level',
  scenarioTrack: 'runtime',
  scenarioDifficulty: 1,
  scenarioVersion: 1,
  scenarioSeed: undefined,

  // Block actions
  addBlock: (type, x, y) => {
    const catalog = getBlockEntry(type);
    if (!catalog) return;

    const existingIds = new Set(get().blocks.map((b) => b.id));
    const id = generateBlockId(type, existingIds);
    const defaultParams = createDefaultParams(catalog.params);

    const newBlock: CanvasBlock = {
      id,
      type,
      label: type,
      x,
      y,
      params: defaultParams,
    };

    set((state) => ({
      blocks: [...state.blocks, newBlock],
    }));
    get().validate();
  },

  removeBlock: (blockId) => {
    set((state) => ({
      blocks: state.blocks.filter((b) => b.id !== blockId),
      edges: state.edges.filter((e) => e.fromBlock !== blockId && e.toBlock !== blockId),
      selectedBlockId: state.selectedBlockId === blockId ? null : state.selectedBlockId,
    }));
    get().validate();
  },

  duplicateBlock: (blockId) => {
    const block = get().blocks.find((b) => b.id === blockId);
    if (!block) return;

    const existingIds = new Set(get().blocks.map((b) => b.id));
    const newId = generateBlockId(block.type, existingIds);

    const newBlock: CanvasBlock = {
      ...block,
      id: newId,
      x: block.x + 40,
      y: block.y + 40,
    };

    set((state) => ({
      blocks: [...state.blocks, newBlock],
      selectedBlockId: newId,
    }));
    get().validate();
  },

  updateBlockPosition: (blockId, x, y) => {
    set((state) => ({
      blocks: state.blocks.map((b) => (b.id === blockId ? { ...b, x, y } : b)),
    }));
  },

  updateBlockParams: (blockId, params) => {
    set((state) => ({
      blocks: state.blocks.map((b) => (b.id === blockId ? { ...b, params } : b)),
    }));
    get().validate();
  },

  updateBlockLabel: (blockId, label) => {
    set((state) => ({
      blocks: state.blocks.map((b) => (b.id === blockId ? { ...b, label } : b)),
    }));
  },

  // Edge actions
  addEdge: (fromBlock, fromPort, toBlock, toPort) => {
    const state = get();
    const from = state.blocks.find((b) => b.id === fromBlock);
    const to = state.blocks.find((b) => b.id === toBlock);
    if (!from || !to) return false;

    const fromCatalog = getBlockEntry(from.type);
    const toCatalog = getBlockEntry(to.type);

    const validation = isValidConnection(from, fromPort, to, toPort, fromCatalog, toCatalog, state.edges);
    if (!validation.valid) return false;

    const existingIds = new Set(state.edges.map((e) => e.id));
    const id = generateEdgeId(existingIds);

    const newEdge: CanvasEdge = {
      id,
      fromBlock,
      fromPort,
      toBlock,
      toPort,
      delay: 0,
    };

    set((state) => ({
      edges: [...state.edges, newEdge],
    }));
    get().validate();
    return true;
  },

  removeEdge: (edgeId) => {
    set((state) => ({
      edges: state.edges.filter((e) => e.id !== edgeId),
      selectedEdgeId: state.selectedEdgeId === edgeId ? null : state.selectedEdgeId,
    }));
    get().validate();
  },

  // Selection
  selectBlock: (blockId) => {
    set({ selectedBlockId: blockId, selectedEdgeId: null });
  },

  selectEdge: (edgeId) => {
    set({ selectedEdgeId: edgeId, selectedBlockId: null });
  },

  clearSelection: () => {
    set({ selectedBlockId: null, selectedEdgeId: null });
  },

  // Viewport
  setMode: (mode) => {
    set({ activeMode: mode });
    get().validate();
  },

  setZoom: (zoom) => {
    set({ zoom: Math.max(0.1, Math.min(3, zoom)) });
  },

  setPan: (x, y) => {
    set({ panX: x, panY: y });
  },

  // Parameters
  updateParameter: (index, param) => {
    set((state) => {
      const newParams = [...state.parameters];
      newParams[index] = param;
      return { parameters: newParams };
    });
    get().validate();
  },

  addParameter: (param) => {
    set((state) => ({
      parameters: [...state.parameters, param],
    }));
  },

  removeParameter: (index) => {
    set((state) => ({
      parameters: state.parameters.filter((_, i) => i !== index),
    }));
    get().validate();
  },

  // Objective
  updateObjective: (index, item) => {
    set((state) => {
      const newObj = [...state.objective];
      newObj[index] = item;
      return { objective: newObj };
    });
  },

  addObjective: (item) => {
    set((state) => ({
      objective: [...state.objective, item],
    }));
  },

  removeObjective: (index) => {
    set((state) => ({
      objective: state.objective.filter((_, i) => i !== index),
    }));
  },

  // Validation
  validate: () => {
    const state = get();
    const issues: ValidationIssue[] = [];

    // Check port arity
    for (const block of state.blocks) {
      const catalog = getBlockEntry(block.type);
      const arityIssues = validatePortArity(block, catalog, state.edges);
      arityIssues.forEach((msg) => {
        issues.push({
          id: `arity-${block.id}-${uuidv4().slice(0, 8)}`,
          type: 'warning',
          message: msg,
          blockId: block.id,
        });
      });
    }

    // Check for disconnected outputs
    for (const block of state.blocks) {
      const catalog = getBlockEntry(block.type);
      if (!catalog) continue;

      if (catalog.ports.includes('out')) {
        const hasOutEdge = state.edges.some((e) => e.fromBlock === block.id && e.fromPort === 'out');
        if (!hasOutEdge && block.type !== 'sink') {
          issues.push({
            id: `disconnected-${block.id}`,
            type: 'warning',
            message: `Block "${block.label}" has no outgoing edge on "out"`,
            blockId: block.id,
          });
        }
      }
    }

    // Check for $param bindings
    for (const block of state.blocks) {
      for (const [key, value] of Object.entries(block.params)) {
        if (typeof value === 'string' && value.startsWith('$')) {
          const paramId = value.slice(1);
          const paramExists = state.parameters.some((p) => p.id === paramId);
          if (!paramExists) {
            issues.push({
              id: `binding-${block.id}-${key}`,
              type: 'error',
              message: `Parameter binding "$${paramId}" does not match any parameter`,
              blockId: block.id,
            });
          }
        }
      }
    }

    set({ validationIssues: issues });
  },

  // Serialization
  exportYaml: () => {
    const state = get();
    return serializeToYaml(
      state.blocks,
      state.edges,
      state.parameters,
      state.objective,
      {
        id: state.scenarioId,
        track: state.scenarioTrack,
        title: state.scenarioTitle,
        titleRu: state.scenarioTitleRu || undefined,
        mode: state.activeMode,
        difficulty: state.scenarioDifficulty,
        version: state.scenarioVersion,
        kind: state.scenarioKind,
        seed: state.scenarioSeed,
      }
    );
  },

  importYaml: (yamlStr) => {
    try {
      const data = deserializeFromYaml(yamlStr);
      set({
        blocks: data.blocks,
        edges: data.edges,
        parameters: data.parameters,
        objective: data.objective,
        scenarioId: data.metadata.id,
        scenarioTitle: data.metadata.title,
        scenarioTitleRu: data.metadata.titleRu || '',
        scenarioKind: data.kind,
        scenarioTrack: data.metadata.track || 'runtime',
        scenarioDifficulty: data.metadata.difficulty,
        scenarioVersion: data.metadata.version,
        activeMode: data.metadata.mode,
        selectedBlockId: null,
        selectedEdgeId: null,
        validationIssues: [],
      });
      get().validate();
    } catch (e) {
      console.error('Failed to import YAML:', e);
      throw new Error(`Invalid YAML: ${e instanceof Error ? e.message : String(e)}`);
    }
  },

  // Getters
  getBlockById: (id) => get().blocks.find((b) => b.id === id),
  getEdgesByBlock: (blockId) =>
    get().edges.filter((e) => e.fromBlock === blockId || e.toBlock === blockId),

  // Metadata setters
  setScenarioId: (id) => set({ scenarioId: id }),
  setScenarioTitle: (title) => set({ scenarioTitle: title }),
  setScenarioTitleRu: (title) => set({ scenarioTitleRu: title }),
  setScenarioKind: (kind) => set({ scenarioKind: kind }),
  setScenarioTrack: (track) => set({ scenarioTrack: track }),
  setScenarioDifficulty: (difficulty) => set({ scenarioDifficulty: difficulty }),
  setScenarioVersion: (version) => set({ scenarioVersion: version }),
  setScenarioSeed: (seed) => set({ scenarioSeed: seed }),
}));