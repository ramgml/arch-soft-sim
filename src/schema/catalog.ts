/**
 * Core block catalog — exactly 20 types (data-model § 3).
 * Each block declares: id, category, ports, and param specs with type/range/default.
 */

// ─── Param specs ────────────────────────────────────────────────────────────

export type ParamType = 'int' | 'float' | 'bool' | 'enum' | 'string';

export interface ParamSpec {
  type: ParamType;
  /** For int/float: [min, max]; for enum: allowed values */
  range?: [number, number] | readonly string[];
  default: number | boolean | string;
  /** Step hint for int/float controls */
  step?: number;
  /** If true, this param accepts "$<paramId>" binding */
  bindable?: boolean;
}

// ─── Block catalog entry ────────────────────────────────────────────────────

export type Port = 'in' | 'out' | 'fail' | 'miss' | 'dlq';
export type BlockCategory = 'concurrency' | 'queues' | 'async' | 'system' | 'ddd' | 'clean';

export interface BlockCatalogEntry {
  id: string;
  category: BlockCategory;
  ports: readonly Port[];
  params: Record<string, ParamSpec>;
}

// ─── Catalog ────────────────────────────────────────────────────────────────

export const BLOCK_CATALOG: Record<string, BlockCatalogEntry> = {
  source: {
    id: 'source',
    category: 'concurrency',
    ports: ['out'],
    params: {
      rate: { type: 'float', range: [0.1, 100000], default: 10 },
      pattern: { type: 'enum', range: ['constant', 'poisson', 'burst', 'ramp'] as const, default: 'constant' },
      burstSize: { type: 'int', range: [1, 10000], default: 10 },
      taskCount: { type: 'int', range: [0, 10_000_000], default: 1000 },
    },
  },
  sink: {
    id: 'sink',
    category: 'concurrency',
    ports: ['in'],
    params: {},
  },
  'worker-pool': {
    id: 'worker-pool',
    category: 'concurrency',
    ports: ['in', 'out', 'fail'],
    params: {
      workers: { type: 'int', range: [1, 1024], default: 4 },
      dist: { type: 'enum', range: ['constant', 'uniform', 'exponential', 'bimodal'] as const, default: 'constant' },
      mean: { type: 'int', range: [0, Infinity], default: 100000 },
      spread: { type: 'int', range: [0, Infinity], default: 0 },
    },
  },
  queue: {
    id: 'queue',
    category: 'queues',
    ports: ['in', 'out'],
    params: {
      capacity: { type: 'int', range: [0, 1_000_000], default: 64 },
      overflow: { type: 'enum', range: ['block', 'drop-new', 'drop-tail', 'fail'] as const, default: 'block' },
    },
  },
  channel: {
    id: 'channel',
    category: 'concurrency',
    ports: ['in', 'out'],
    params: {
      capacity: { type: 'int', range: [0, 1_000_000], default: 0 },
    },
  },
  mutex: {
    id: 'mutex',
    category: 'concurrency',
    ports: ['in', 'out'],
    params: {
      holdTime: { type: 'int', range: [0, Infinity], default: 50000 },
      fairness: { type: 'enum', range: ['fifo', 'priority'] as const, default: 'fifo' },
    },
  },
  'event-loop': {
    id: 'event-loop',
    category: 'async',
    ports: ['in', 'out'],
    params: {
      sliceLimit: { type: 'int', range: [0, Infinity], default: 4000 },
      lagWarning: { type: 'int', range: [0, Infinity], default: 50000 },
    },
  },
  'timeout-retry': {
    id: 'timeout-retry',
    category: 'queues',
    ports: ['in', 'out', 'dlq'],
    params: {
      timeout: { type: 'int', range: [0, Infinity], default: 200000 },
      retries: { type: 'int', range: [0, 20], default: 3 },
      backoff: { type: 'enum', range: ['fixed', 'exponential'] as const, default: 'exponential' },
      backoffBase: { type: 'int', range: [0, Infinity], default: 50000 },
      jitter: { type: 'float', range: [0, 1], default: 0.2 },
    },
  },
  'load-balancer': {
    id: 'load-balancer',
    category: 'system',
    ports: ['in', 'out'],
    params: {
      strategy: { type: 'enum', range: ['round-robin', 'random', 'least-connections', 'ewma'] as const, default: 'round-robin' },
    },
  },
  'rate-limiter': {
    id: 'rate-limiter',
    category: 'queues',
    ports: ['in', 'out'],
    params: {
      rps: { type: 'float', range: [0.1, 1_000_000], default: 100 },
      burst: { type: 'int', range: [1, 1_000_000], default: 20 },
      strategy: { type: 'enum', range: ['token-bucket'] as const, default: 'token-bucket' },
    },
  },
  cache: {
    id: 'cache',
    category: 'system',
    ports: ['in', 'out', 'miss'],
    params: {
      capacity: { type: 'int', range: [1, 1_000_000], default: 1024 },
      ttl: { type: 'int', range: [0, Infinity], default: 30_000_000 },
      hitLatency: { type: 'int', range: [0, Infinity], default: 1000 },
      missLatency: { type: 'int', range: [0, Infinity], default: 100000 },
      invalidation: { type: 'enum', range: ['ttl', 'explicit'] as const, default: 'ttl' },
    },
  },
  database: {
    id: 'database',
    category: 'system',
    ports: ['in', 'out', 'fail'],
    params: {
      shards: { type: 'int', range: [1, 1024], default: 4 },
      replicas: { type: 'int', range: [1, 5], default: 2 },
      replication: { type: 'enum', range: ['sync', 'async'] as const, default: 'async' },
      serviceTime: { type: 'int', range: [0, Infinity], default: 50000 },
      keyDistribution: { type: 'enum', range: ['uniform', 'zipf'] as const, default: 'uniform' },
    },
  },
  'circuit-breaker': {
    id: 'circuit-breaker',
    category: 'system',
    ports: ['in', 'out', 'fail'],
    params: {
      errorRateThreshold: { type: 'float', range: [0, 1], default: 0.5 },
      window: { type: 'int', range: [0, Infinity], default: 10_000_000 },
      cooldown: { type: 'int', range: [0, Infinity], default: 5_000_000 },
      halfOpenProbes: { type: 'int', range: [1, 100], default: 3 },
    },
  },
  service: {
    id: 'service',
    category: 'system',
    ports: ['in', 'out', 'fail'],
    params: {
      latency: { type: 'int', range: [0, Infinity], default: 200000 },
      errorRate: { type: 'float', range: [0, 1], default: 0.01 },
      dist: { type: 'enum', range: ['constant', 'exponential'] as const, default: 'exponential' },
    },
  },
  'bounded-context': {
    id: 'bounded-context',
    category: 'ddd',
    ports: [],
    params: {
      name: { type: 'string', default: 'context' },
    },
  },
  aggregate: {
    id: 'aggregate',
    category: 'ddd',
    ports: ['in', 'out'],
    params: {
      optimistic: { type: 'bool', default: true },
      maxRetries: { type: 'int', range: [0, 20], default: 3 },
    },
  },
  'domain-event': {
    id: 'domain-event',
    category: 'ddd',
    ports: ['in', 'out'],
    params: {
      name: { type: 'string', default: 'event' },
    },
  },
  port: {
    id: 'port',
    category: 'clean',
    ports: ['in', 'out'],
    params: {
      name: { type: 'string', default: 'port' },
    },
  },
  adapter: {
    id: 'adapter',
    category: 'clean',
    ports: ['in', 'out'],
    params: {
      name: { type: 'string', default: 'adapter' },
      direction: { type: 'enum', range: ['driving', 'driven'] as const, default: 'driving' },
    },
  },
  layer: {
    id: 'layer',
    category: 'clean',
    ports: ['in', 'out'],
    params: {
      name: { type: 'string', default: 'layer' },
      level: { type: 'int', range: [0, 9], default: 0 },
    },
  },
} as const;

// ─── Core metrics (simulation-engine § 5.2) ────────────────────────────────

export const CORE_METRICS = [
  'throughput',
  'completed_tasks',
  'latency_p50',
  'latency_p95',
  'latency_p99',
  'queue_depth',
  'drop_rate',
  'error_rate',
  'dlq_count',
  'event_loop_lag',
  'utilization',
  'retries',
  'cache_hit_ratio',
  'staleness',
  'availability',
  'invariant_violations',
  'cost',
] as const;

export type CoreMetricId = (typeof CORE_METRICS)[number];

// ─── Core check rules (data-model § 7) ─────────────────────────────────────

export const CORE_CHECK_RULES = ['dependency-rule', 'context-isolation'] as const;
export type CoreCheckRuleId = (typeof CORE_CHECK_RULES)[number];

// ─── Core tracks ────────────────────────────────────────────────────────────

export const CORE_TRACK_IDS = ['runtime', 'system-design', 'architecture'] as const;
export type CoreTrackId = (typeof CORE_TRACK_IDS)[number];

// ─── Core modes ─────────────────────────────────────────────────────────────

export const CORE_MODES = ['concurrency', 'async', 'queues', 'system', 'ddd', 'clean'] as const;
export type CoreMode = (typeof CORE_MODES)[number];

// ─── Track → modes mapping (data-model § 6 rule 5) ──────────────────────────

export const TRACK_MODES: Record<CoreTrackId, readonly CoreMode[]> = {
  runtime: ['concurrency', 'async', 'queues'],
  'system-design': ['system'],
  architecture: ['ddd', 'clean'],
};

// ─── Mode → allowed categories mapping (data-model § 6 rule 6) ──────────────

export const MODE_CATEGORIES: Record<CoreMode, readonly BlockCategory[]> = {
  concurrency: ['concurrency', 'queues', 'system'],
  async: ['concurrency', 'queues', 'system', 'async'],
  queues: ['concurrency', 'queues', 'system'],
  system: ['concurrency', 'queues', 'system'],
  ddd: ['concurrency', 'queues', 'system', 'async', 'ddd', 'clean'],
  clean: ['concurrency', 'queues', 'system', 'async', 'ddd', 'clean'],
};

// ─── Fault actions (simulation-engine § 6.2) ────────────────────────────────

export const FAULT_ACTIONS = [
  'partition-start',
  'partition-end',
  'replica-down',
  'replica-up',
  'service-down',
  'service-up',
] as const;

// ─── Parameter types ────────────────────────────────────────────────────────

export const PARAM_TYPES = ['int', 'float', 'bool', 'enum'] as const;

// ─── Comparators ────────────────────────────────────────────────────────────

export const COMPARATORS = ['<=', '>=', '=='] as const;

// ─── Core profile terms (data-model § 9) ────────────────────────────────────

export const CORE_PROFILE_TERMS = [
  'execution-unit',
  'queue',
  'channel',
  'mutex',
  'atomic',
  'wait-select',
  'timeout',
  'backoff-retry',
  'event-loop',
  'future',
  'backpressure',
  'circuit-breaker',
  'aggregate',
  'bounded-context',
  'domain-event',
  'port',
  'adapter',
  'dependency-rule',
] as const;

// ─── Helper: get block entry or undefined ────────────────────────────────────

export function getBlockEntry(typeId: string): BlockCatalogEntry | undefined {
  return BLOCK_CATALOG[typeId];
}

/** Check if a type is a core block type or a namespaced pack type */
export function isBlockTypeId(typeId: string): boolean {
  if (BLOCK_CATALOG[typeId]) return true;
  // Namespaced: <packId>/<type>
  return /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(typeId);
}

/** Check if a type is a namespaced pack type */
export function isNamespacedId(id: string): boolean {
  return /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(id);
}