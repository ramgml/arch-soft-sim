// Normative constants transcribed from docs/data-model.md (Phase 0, v0.1.0).
// § references in comments point to that document unless noted otherwise.
// The core set is FROZEN (AGENTS.md rule 3): 20 blocks / 17 metrics /
// 2 check rules / 18 profile terms / 3 core tracks. Changing any table here
// is a spec change and requires a PR against the normative docs first.

// ---- § 3 Block catalog -----------------------------------------------------

/** Port ids — § 3 preamble: task ingress / successful egress / error / cache miss / dead-letter. */
export type PortId = 'in' | 'out' | 'fail' | 'miss' | 'dlq';

/** § 3 categories. */
export type BlockCategory = 'concurrency' | 'queues' | 'system' | 'async' | 'ddd' | 'clean';

/** § 2 parameters[].type. */
export type ScenarioParamType = 'int' | 'float' | 'bool' | 'enum';

/** § 3 params column types (adds `string` used by structural blocks). */
export type BlockParamType = ScenarioParamType | 'string';

/** One `name: type range = default` cell of the § 3 table. */
export interface ParamDecl {
  type: BlockParamType;
  /** Inclusive bounds; int µs without an explicit range are unbounded (spec gives none). */
  min?: number;
  max?: number;
  /** enum values, `enum` type only. */
  values?: readonly string[];
  default: number | boolean | string;
}

export interface BlockDecl {
  id: string;
  category: BlockCategory;
  ports: readonly PortId[];
  params: Readonly<Record<string, ParamDecl>>;
  /** Code primitive without a registered decl (engine § 9): any § 4 port, any param —
   *  range/port validation applies once the PrimitiveRegistry provides the decl. */
  opaque?: boolean;
  /** § 8 preset: the core/pack type this preset builds on (runtime semantics + params). */
  extendsType?: string;
}

const p = {
  int: (min: number | undefined, max: number | undefined, dflt: number): ParamDecl => ({ type: 'int', min, max, default: dflt }),
  float: (min: number | undefined, max: number | undefined, dflt: number): ParamDecl => ({ type: 'float', min, max, default: dflt }),
  str: (dflt: string): ParamDecl => ({ type: 'string', default: dflt }),
  bool: (dflt: boolean): ParamDecl => ({ type: 'bool', default: dflt }),
  en: (values: string[], dflt: string): ParamDecl => ({ type: 'enum', values, default: dflt }),
} as const;

/** Exactly the 20 core types of § 3 — the closed core catalog. */
export const CORE_BLOCKS: readonly BlockDecl[] = [
  { id: 'source', category: 'concurrency', ports: ['out'], params: {
    rate: p.float(0.1, 100000, 10), pattern: p.en(['constant', 'poisson', 'burst', 'ramp'], 'constant'),
    burstSize: p.int(1, 10000, 10), taskCount: p.int(0, 10_000_000, 1000),
    key: p.str(''), writeShare: p.float(0, 1, 0),
    blockingShare: p.float(0, 1, 0), blockingUs: p.int(1, 10_000_000, 1_000_000),
  } },
  { id: 'sink', category: 'concurrency', ports: ['in'], params: {} },
  { id: 'worker-pool', category: 'concurrency', ports: ['in', 'out', 'fail'], params: {
    workers: p.int(1, 1024, 4), dist: p.en(['constant', 'uniform', 'exponential', 'bimodal'], 'constant'),
    mean: p.int(undefined, undefined, 100000), spread: p.int(undefined, undefined, 0),
  } },
  { id: 'queue', category: 'queues', ports: ['in', 'out'], params: {
    capacity: p.int(0, 1_000_000, 64), overflow: p.en(['block', 'drop-new', 'drop-tail', 'fail'], 'block'),
  } },
  { id: 'channel', category: 'concurrency', ports: ['in', 'out'], params: {
    capacity: p.int(0, 1_000_000, 0),
  } },
  { id: 'mutex', category: 'concurrency', ports: ['in', 'out'], params: {
    holdTime: p.int(undefined, undefined, 50000), fairness: p.en(['fifo', 'priority'], 'fifo'),
  } },
  { id: 'event-loop', category: 'async', ports: ['in', 'out'], params: {
    sliceLimit: p.int(undefined, undefined, 4000), lagWarning: p.int(undefined, undefined, 50000),
  } },
  { id: 'timeout-retry', category: 'queues', ports: ['in', 'out', 'dlq'], params: {
    timeout: p.int(undefined, undefined, 200000), retries: p.int(0, 20, 3),
    backoff: p.en(['fixed', 'exponential'], 'exponential'), backoffBase: p.int(undefined, undefined, 50000),
    jitter: p.float(0, 1, 0.2),
  } },
  { id: 'load-balancer', category: 'system', ports: ['in', 'out'], params: {
    strategy: p.en(['round-robin', 'random', 'least-connections', 'ewma'], 'round-robin'),
  } },
  { id: 'rate-limiter', category: 'queues', ports: ['in', 'out'], params: {
    rps: p.float(0.1, 1_000_000, 100), burst: p.int(1, 1_000_000, 20), strategy: p.en(['token-bucket'], 'token-bucket'),
  } },
  { id: 'cache', category: 'system', ports: ['in', 'out', 'miss'], params: {
    capacity: p.int(1, 1_000_000, 1024), ttl: p.int(undefined, undefined, 30_000_000),
    hitLatency: p.int(undefined, undefined, 1000), missLatency: p.int(undefined, undefined, 100000),
    invalidation: p.en(['ttl', 'explicit'], 'ttl'),
  } },
  { id: 'database', category: 'system', ports: ['in', 'out', 'fail'], params: {
    shards: p.int(1, 1024, 4), replicas: p.int(1, 5, 2), replication: p.en(['sync', 'async'], 'async'),
    serviceTime: p.int(undefined, undefined, 50000), keyDistribution: p.en(['uniform', 'zipf'], 'uniform'),
  } },
  { id: 'circuit-breaker', category: 'system', ports: ['in', 'out', 'fail'], params: {
    errorRateThreshold: p.float(0, 1, 0.5), window: p.int(undefined, undefined, 10_000_000),
    cooldown: p.int(undefined, undefined, 5_000_000), halfOpenProbes: p.int(1, 100, 3),
  } },
  { id: 'service', category: 'system', ports: ['in', 'out', 'fail'], params: {
    latency: p.int(undefined, undefined, 200000), errorRate: p.float(0, 1, 0.01),
    dist: p.en(['constant', 'exponential'], 'exponential'),
  } },
  { id: 'bounded-context', category: 'ddd', ports: [], params: { name: p.str('context') } },
  { id: 'aggregate', category: 'ddd', ports: ['in', 'out'], params: {
    optimistic: p.bool(true), maxRetries: p.int(0, 20, 3),
  } },
  { id: 'domain-event', category: 'ddd', ports: ['in', 'out'], params: { name: p.str('event') } },
  { id: 'port', category: 'clean', ports: ['in', 'out'], params: { name: p.str('port') } },
  { id: 'adapter', category: 'clean', ports: ['in', 'out'], params: {
    name: p.str('adapter'), direction: p.en(['driving', 'driven'], 'driving'),
  } },
  { id: 'layer', category: 'clean', ports: ['in', 'out'], params: {
    name: p.str('layer'), level: p.int(0, 9, 0),
  } },
];

export const CORE_BLOCK_IDS: Record<string, true> = Object.fromEntries(CORE_BLOCKS.map((b) => [b.id, true as const]));

const BLOCK_DECL_BY_TYPE: Record<string, BlockDecl> = Object.fromEntries(CORE_BLOCKS.map((b) => [b.id, b]));

/** Catalog lookup by block `type`; pack types (`<packId>/<type>`) are resolved by the caller's registry. */
export function blockDecl(type: string): BlockDecl | undefined {
  return BLOCK_DECL_BY_TYPE[type];
}

// ---- § 6 Validation rules: tracks and modes --------------------------------

/** § 6 rule 5 table (byte-identical twin lives in docs/architecture.md § 3). */
export interface CoreTrackDecl {
  id: string;
  /** allowed `mode` values */
  modes: readonly string[];
}

export const CORE_TRACKS: readonly CoreTrackDecl[] = [
  { id: 'runtime', modes: ['concurrency', 'async', 'queues'] },
  { id: 'system-design', modes: ['system'] },
  { id: 'architecture', modes: ['ddd', 'clean'] },
];

export const CORE_TRACK_IDS: Record<string, true> = Object.fromEntries(CORE_TRACKS.map((t) => [t.id, true as const]));

/** The six core modes (§ 2 metadata.mode). */
export const CORE_MODES: readonly string[] = ['concurrency', 'async', 'queues', 'system', 'ddd', 'clean'];

/** § 6 rule 6: mode → allowed block categories. */
export const MODE_CATEGORIES: Readonly<Record<string, readonly BlockCategory[]>> = {
  concurrency: ['concurrency', 'queues', 'system'],
  async: ['concurrency', 'queues', 'system', 'async'],
  queues: ['concurrency', 'queues', 'system'],
  system: ['concurrency', 'queues', 'system'],
  ddd: ['concurrency', 'queues', 'system', 'async', 'ddd', 'clean'],
  clean: ['concurrency', 'queues', 'system', 'async', 'ddd', 'clean'],
};

// ---- engine § 5.2 Core metric list ----------------------------------------

/** Exactly the 17 core metric ids (docs/simulation-engine.md § 5.2). */
export const CORE_METRICS: readonly string[] = [
  'throughput', 'completed_tasks', 'latency_p50', 'latency_p95', 'latency_p99',
  'queue_depth', 'drop_rate', 'error_rate', 'dlq_count', 'event_loop_lag',
  'utilization', 'retries', 'cache_hit_ratio', 'staleness', 'availability',
  'invariant_violations', 'cost',
];

export const CORE_METRIC_IDS: Record<string, true> = Object.fromEntries(CORE_METRICS.map((m) => [m, true as const]));

/** engine § 8.3 comparator set (§ 2 objective items). */
export const METRIC_COMPARATORS: readonly string[] = ['<=', '>=', '=='];

// ---- § 7 Check rules -------------------------------------------------------

export interface CheckRuleDecl {
  id: string;
  params: Readonly<Record<string, ParamDecl>>;
}

/** The 2 core check rules with their declared params (§ 7). */
export const CORE_CHECK_RULES: readonly CheckRuleDecl[] = [
  { id: 'dependency-rule', params: {} },
  {
    id: 'context-isolation',
    params: {
      maxCrossCallsPerUseCase: p.int(undefined, undefined, 2),
      minContexts: p.int(undefined, undefined, 0),
    },
  },
];

export const CORE_CHECK_RULE_IDS: Record<string, true> = Object.fromEntries(CORE_CHECK_RULES.map((r) => [r.id, true as const]));

// ---- § 9 Language profiles -------------------------------------------------

/** Exactly the 18 core term keys (§ 9, closed). */
export const CORE_TERMS: readonly string[] = [
  'execution-unit', 'queue', 'channel', 'mutex', 'atomic', 'wait-select', 'timeout',
  'backoff-retry', 'event-loop', 'future', 'backpressure', 'circuit-breaker',
  'aggregate', 'bounded-context', 'domain-event', 'port', 'adapter', 'dependency-rule',
];

export const CORE_TERM_KEYS: Record<string, true> = Object.fromEntries(CORE_TERMS.map((t) => [t, true as const]));

export const PROFILE_LOCALES: readonly string[] = ['en', 'ru'];
export const CORE_PROFILE_IDS: readonly string[] = ['go', 'java', 'python', 'rust'];

// ---- id shapes (§ 2, § 8) ---------------------------------------------------

/** kebab-case Latin id: `metadata.id`, palette ids, level ids, … */
export const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** `<packId>/<id>` — every id a pack provides is namespaced (§ 8 namespace rules). */
export const PACK_QUALIFIED_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** `$<paramId>` live binding (§ 5). */
export const PARAM_BINDING_RE = /^\$[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isPackQualified(id: string): boolean {
  return id.includes('/');
}
