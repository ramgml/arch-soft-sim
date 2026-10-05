/**
 * Block catalog — mirrors the core 20 block types from data-model § 3.
 * This is a subset of the catalog from @praxis/schema, embedded for the UI.
 */

import type { BlockCatalogEntry, BlockCategory, Port, ParamSpec } from '../types';

export const BLOCK_CATALOG: Record<string, BlockCatalogEntry> = {
  source: {
    id: 'source',
    category: 'concurrency',
    ports: ['out'],
    params: {
      rate: { type: 'float', range: [0.1, 100000], default: 10, step: 1 },
      pattern: { type: 'enum', range: ['constant', 'poisson', 'burst', 'ramp'], default: 'constant' },
      burstSize: { type: 'int', range: [1, 10000], default: 10, step: 1 },
      taskCount: { type: 'int', range: [0, 10000000], default: 1000, step: 100 },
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
      workers: { type: 'int', range: [1, 1024], default: 4, step: 1 },
      dist: { type: 'enum', range: ['constant', 'uniform', 'exponential', 'bimodal'], default: 'constant' },
      mean: { type: 'int', range: [0, Infinity], default: 100000, step: 10000 },
      spread: { type: 'int', range: [0, Infinity], default: 0, step: 1000 },
    },
  },
  queue: {
    id: 'queue',
    category: 'queues',
    ports: ['in', 'out'],
    params: {
      capacity: { type: 'int', range: [0, 1000000], default: 64, step: 1 },
      overflow: { type: 'enum', range: ['block', 'drop-new', 'drop-tail', 'fail'], default: 'block' },
    },
  },
  channel: {
    id: 'channel',
    category: 'concurrency',
    ports: ['in', 'out'],
    params: {
      capacity: { type: 'int', range: [0, 1000000], default: 0, step: 1 },
    },
  },
  mutex: {
    id: 'mutex',
    category: 'concurrency',
    ports: ['in', 'out'],
    params: {
      holdTime: { type: 'int', range: [0, Infinity], default: 50000, step: 5000 },
      fairness: { type: 'enum', range: ['fifo', 'priority'], default: 'fifo' },
    },
  },
  'event-loop': {
    id: 'event-loop',
    category: 'async',
    ports: ['in', 'out'],
    params: {
      sliceLimit: { type: 'int', range: [0, Infinity], default: 4000, step: 500 },
      lagWarning: { type: 'int', range: [0, Infinity], default: 50000, step: 5000 },
    },
  },
  'timeout-retry': {
    id: 'timeout-retry',
    category: 'queues',
    ports: ['in', 'out', 'dlq'],
    params: {
      timeout: { type: 'int', range: [0, Infinity], default: 200000, step: 10000 },
      retries: { type: 'int', range: [0, 20], default: 3, step: 1 },
      backoff: { type: 'enum', range: ['fixed', 'exponential'], default: 'exponential' },
      backoffBase: { type: 'int', range: [0, Infinity], default: 50000, step: 5000 },
      jitter: { type: 'float', range: [0, 1], default: 0.2, step: 0.1 },
    },
  },
  'load-balancer': {
    id: 'load-balancer',
    category: 'system',
    ports: ['in', 'out'],
    params: {
      strategy: { type: 'enum', range: ['round-robin', 'random', 'least-connections', 'ewma'], default: 'round-robin' },
    },
  },
  'rate-limiter': {
    id: 'rate-limiter',
    category: 'queues',
    ports: ['in', 'out'],
    params: {
      rps: { type: 'float', range: [0.1, 1000000], default: 100, step: 10 },
      burst: { type: 'int', range: [1, 1000000], default: 20, step: 1 },
      strategy: { type: 'enum', range: ['token-bucket'], default: 'token-bucket' },
    },
  },
  cache: {
    id: 'cache',
    category: 'system',
    ports: ['in', 'out', 'miss'],
    params: {
      capacity: { type: 'int', range: [1, 1000000], default: 1024, step: 1 },
      ttl: { type: 'int', range: [0, Infinity], default: 30000000, step: 1000000 },
      hitLatency: { type: 'int', range: [0, Infinity], default: 1000, step: 100 },
      missLatency: { type: 'int', range: [0, Infinity], default: 100000, step: 10000 },
      invalidation: { type: 'enum', range: ['ttl', 'explicit'], default: 'ttl' },
    },
  },
  database: {
    id: 'database',
    category: 'system',
    ports: ['in', 'out', 'fail'],
    params: {
      shards: { type: 'int', range: [1, 1024], default: 4, step: 1 },
      replicas: { type: 'int', range: [1, 5], default: 2, step: 1 },
      replication: { type: 'enum', range: ['sync', 'async'], default: 'async' },
      serviceTime: { type: 'int', range: [0, Infinity], default: 50000, step: 5000 },
      keyDistribution: { type: 'enum', range: ['uniform', 'zipf'], default: 'uniform' },
    },
  },
  'circuit-breaker': {
    id: 'circuit-breaker',
    category: 'system',
    ports: ['in', 'out', 'fail'],
    params: {
      errorRateThreshold: { type: 'float', range: [0, 1], default: 0.5, step: 0.1 },
      window: { type: 'int', range: [0, Infinity], default: 10000000, step: 1000000 },
      cooldown: { type: 'int', range: [0, Infinity], default: 5000000, step: 500000 },
      halfOpenProbes: { type: 'int', range: [1, 100], default: 3, step: 1 },
    },
  },
  service: {
    id: 'service',
    category: 'system',
    ports: ['in', 'out', 'fail'],
    params: {
      latency: { type: 'int', range: [0, Infinity], default: 200000, step: 10000 },
      errorRate: { type: 'float', range: [0, 1], default: 0.01, step: 0.01 },
      dist: { type: 'enum', range: ['constant', 'exponential'], default: 'exponential' },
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
      maxRetries: { type: 'int', range: [0, 20], default: 3, step: 1 },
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
      direction: { type: 'enum', range: ['driving', 'driven'], default: 'driving' },
    },
  },
  layer: {
    id: 'layer',
    category: 'clean',
    ports: ['in', 'out'],
    params: {
      name: { type: 'string', default: 'layer' },
      level: { type: 'int', range: [0, 9], default: 0, step: 1 },
    },
  },
};

/**
 * Get block catalog entry by type id.
 */
export function getBlockEntry(typeId: string): BlockCatalogEntry | undefined {
  return BLOCK_CATALOG[typeId];
}

/**
 * Get all block types for a given mode.
 */
export function getBlocksForMode(mode: string): BlockCatalogEntry[] {
  const modeCategories: Record<string, BlockCategory[]> = {
    concurrency: ['concurrency', 'queues', 'system'],
    async: ['concurrency', 'queues', 'system', 'async'],
    queues: ['concurrency', 'queues', 'system'],
    system: ['concurrency', 'queues', 'system'],
    ddd: ['concurrency', 'queues', 'system', 'async', 'ddd', 'clean'],
    clean: ['concurrency', 'queues', 'system', 'async', 'ddd', 'clean'],
  };

  const categories = modeCategories[mode] || [];
  return Object.values(BLOCK_CATALOG).filter((entry) => categories.includes(entry.category));
}

/**
 * Category display colors.
 */
export const CATEGORY_COLORS: Record<BlockCategory, number> = {
  concurrency: 0x4a90d9,
  queues: 0x7b68ee,
  async: 0x50c878,
  system: 0xe8a838,
  ddd: 0xe85858,
  clean: 0x58c8c8,
};

/**
 * Get the color for a block type.
 */
export function getBlockColor(typeId: string): number {
  const entry = BLOCK_CATALOG[typeId];
  if (!entry) return 0x888888;
  return CATEGORY_COLORS[entry.category] || 0x888888;
}