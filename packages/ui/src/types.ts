/**
 * Canvas types for the Praxis UI.
 * These mirror the scenario schema but are optimized for the canvas state.
 */

export type Port = 'in' | 'out' | 'fail' | 'miss' | 'dlq';
export type BlockCategory = 'concurrency' | 'queues' | 'async' | 'system' | 'ddd' | 'clean';

export interface ParamSpec {
  type: 'int' | 'float' | 'bool' | 'enum' | 'string';
  range?: [number, number] | readonly string[];
  default: number | boolean | string;
  step?: number;
  bindable?: boolean;
}

export interface BlockCatalogEntry {
  id: string;
  category: BlockCategory;
  ports: readonly Port[];
  params: Record<string, ParamSpec>;
  label?: string;
}

export interface CanvasBlock {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  params: Record<string, number | boolean | string>;
  // UI state
  selected?: boolean;
}

export interface CanvasEdge {
  id: string;
  fromBlock: string;
  fromPort: Port;
  toBlock: string;
  toPort: Port;
  delay: number;
  // UI state
  selected?: boolean;
}

export interface ScenarioParameter {
  id: string;
  label: string;
  type: 'int' | 'float' | 'bool' | 'enum';
  min?: number;
  max?: number;
  default: number | boolean | string;
  step?: number;
  enum?: string[];
}

export interface ObjectiveMetric {
  metric: string;
  comparator: '<=' | '>=' | '==';
  threshold: number;
  window?: number;
}

export interface ObjectiveItem {
  kind: 'metric' | 'check';
  when?: { param: string; value: string | number | boolean };
  metric?: ObjectiveMetric;
  rule?: string;
  params?: Record<string, unknown>;
}

export interface ValidationIssue {
  id: string;
  type: 'error' | 'warning';
  message: string;
  blockId?: string;
  edgeId?: string;
}

export interface ConnectionAttempt {
  fromBlock: string;
  fromPort: Port;
  toBlock: string;
  toPort: Port;
}