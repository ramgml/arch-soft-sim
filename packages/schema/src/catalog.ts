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
  /** Learner-facing hint: what the parameter means, with its unit. EN. */
  doc?: string;
  /** RU mirror of `doc` (the titleRu precedent — both shown by the Inspector). */
  docRu?: string;
}

export interface BlockDecl {
  id: string;
  category: BlockCategory;
  ports: readonly PortId[];
  params: Readonly<Record<string, ParamDecl>>;
  /** Learner-facing hint: purpose, typical use, port semantics. EN. */
  doc?: string;
  /** RU mirror of `doc` (the titleRu precedent — both shown by the palette tooltip). */
  docRu?: string;
  /** Code primitive without a registered decl (engine § 9): any § 4 port, any param —
   *  range/port validation applies once the PrimitiveRegistry provides the decl. */
  opaque?: boolean;
  /** § 8 preset: the core/pack type this preset builds on (runtime semantics + params). */
  extendsType?: string;
}

/** Textual hint pair: [EN, RU]. Blocks and params carry them so the two
 *  languages cannot drift apart at a call site. */
type Hint = readonly [en: string, ru: string];

const p = {
  int: (min: number | undefined, max: number | undefined, dflt: number, hint?: Hint): ParamDecl => ({
    type: 'int', min, max, default: dflt, ...(hint ? { doc: hint[0], docRu: hint[1] } : {}),
  }),
  float: (min: number | undefined, max: number | undefined, dflt: number, hint?: Hint): ParamDecl => ({
    type: 'float', min, max, default: dflt, ...(hint ? { doc: hint[0], docRu: hint[1] } : {}),
  }),
  str: (dflt: string, hint?: Hint): ParamDecl => ({
    type: 'string', default: dflt, ...(hint ? { doc: hint[0], docRu: hint[1] } : {}),
  }),
  bool: (dflt: boolean, hint?: Hint): ParamDecl => ({
    type: 'bool', default: dflt, ...(hint ? { doc: hint[0], docRu: hint[1] } : {}),
  }),
  en: (values: string[], dflt: string, hint?: Hint): ParamDecl => ({
    type: 'enum', values, default: dflt, ...(hint ? { doc: hint[0], docRu: hint[1] } : {}),
  }),
} as const;

/** Exactly the 20 core types of § 3 — the closed core catalog. */
export const CORE_BLOCKS: readonly BlockDecl[] = [
  {
    id: 'source', category: 'concurrency', ports: ['out'],
    doc: 'Task generator: emits tasks at "rate" following a traffic pattern. Optional params adapt it to scenarios — shard key and write share for storage levels, blocking-call share for the event loop.',
    docRu: 'Генератор задач: создаёт задачи с интенсивностью "rate" по выбранному профилю трафика. Необязательные параметры адаптируют его под сценарии — ключ шардирования и доля записей для уровней хранилищ, доля блокирующих вызовов для event loop.',
    params: {
      rate: p.float(0.1, 100000, 10, ['Task arrival rate, tasks/s', 'Интенсивность поступления задач, задач/с']),
      pattern: p.en(['constant', 'poisson', 'burst', 'ramp'], 'constant', ['Traffic pattern: constant, random (poisson), spikes (burst), growing (ramp)', 'Профиль трафика: постоянный, случайный (poisson), всплески (burst), нарастающий (ramp)']),
      burstSize: p.int(1, 10000, 10, ['Tasks per burst when pattern = burst', 'Размер всплеска при pattern = burst']),
      taskCount: p.int(0, 10_000_000, 1000, ['Total tasks to generate (0 — generate nothing)', 'Всего задач к генерации (0 — не генерировать)']),
      key: p.str('', ['Shard key carried by generated writes (database levels)', 'Ключ шардирования у генерируемых записей (уровни с database)']),
      writeShare: p.float(0, 1, 0, ['Share of writes among tasks (0..1); the rest are reads', 'Доля записей среди задач (0..1); остальные — чтения']),
      blockingShare: p.float(0, 1, 0, ['Share of tasks executing a blocking call (event-loop scenarios)', 'Доля задач с блокирующим вызовом (сценарии event loop)']),
      blockingUs: p.int(1, 10_000_000, 1_000_000, ['Duration of the blocking call, µs', 'Длительность блокирующего вызова, мкс']),
    },
  },
  {
    id: 'sink', category: 'concurrency', ports: ['in'],
    doc: 'Task sink: completes arriving tasks and feeds the completed-tasks metric.',
    docRu: 'Приёмник задач: завершает поступающие задачи и питает метрику completed_tasks.',
    params: {},
  },
  {
    id: 'worker-pool', category: 'concurrency', ports: ['in', 'out', 'fail'],
    doc: 'Fixed pool of workers, one task at a time each; service time follows "dist" around "mean" (± "spread"). Failed tasks leave through the fail port.',
    docRu: 'Пул фиксированного числа воркеров, каждый выполняет одну задачу за раз; время обслуживания по "dist" вокруг "mean" (± "spread"). Неудачные задачи уходят через порт fail.',
    params: {
      workers: p.int(1, 1024, 4, ['Workers in the pool', 'Число воркеров в пуле']),
      dist: p.en(['constant', 'uniform', 'exponential', 'bimodal'], 'constant', ['Service-time distribution', 'Распределение времени обслуживания']),
      mean: p.int(undefined, undefined, 100000, ['Mean service time, µs', 'Среднее время обслуживания, мкс']),
      spread: p.int(undefined, undefined, 0, ['Spread around the mean, µs (0 — exactly mean)', 'Разброс вокруг среднего, мкс (0 — точно mean)']),
    },
  },
  {
    id: 'queue', category: 'queues', ports: ['in', 'out'],
    doc: 'FIFO buffer between producer and consumer: absorbs bursts, applies backpressure. When the buffer is full, the "overflow" policy decides.',
    docRu: 'Очередь FIFO между источником и потребителем: сглаживает всплески, передаёт backpressure. При заполнении буфера действует политика "overflow".',
    params: {
      capacity: p.int(0, 1_000_000, 64, ['Buffer size in tasks', 'Размер буфера, задач']),
      overflow: p.en(['block', 'drop-new', 'drop-tail', 'fail'], 'block', ['Policy when full: block — stop the producer (backpressure), drop-new — reject new arrivals, drop-tail — evict the oldest, fail — reject with an error', 'Политика при переполнении: block — остановить источник (backpressure), drop-new — отказ новым задачам, drop-tail — вытеснить самую старую, fail — отказ с ошибкой']),
    },
  },
  {
    id: 'channel', category: 'concurrency', ports: ['in', 'out'],
    doc: 'Handoff channel between pipeline stages; a bounded capacity makes senders wait once it fills (backpressure inside the pipeline).',
    docRu: 'Канал передачи между стадиями конвейера; ограниченный capacity заставляет отправителей ждать при заполнении (backpressure внутри конвейера).',
    params: {
      capacity: p.int(0, 1_000_000, 0, ['Buffer size in tasks (bounded channel)', 'Размер буфера, задач (ограниченный канал)']),
    },
  },
  {
    id: 'mutex', category: 'concurrency', ports: ['in', 'out'],
    doc: 'Mutual exclusion: tasks serialize on the lock and hold it for "holdTime". "fairness" picks fifo order or priority access. Two mutexes taken in opposite orders deadlock — that is the A3-level trap.',
    docRu: 'Взаимное исключение: задачи выстраиваются на захват мьютекса и держат его "holdTime". "fairness" выбирает очередь fifo или приоритетный доступ. Два мьютекса, захватываемые в разном порядке, дают дедлок — это ловушка уровня A3.',
    params: {
      holdTime: p.int(undefined, undefined, 50000, ['How long the lock is held per task, µs', 'Время удержания лока на задачу, мкс']),
      fairness: p.en(['fifo', 'priority'], 'fifo', ['Waiting order: fifo or priority', 'Порядок ожидания: fifo или priority']),
    },
  },
  {
    id: 'event-loop', category: 'async', ports: ['in', 'out'],
    doc: 'Single-threaded loop: tasks run in non-blocking slices; a slice longer than "sliceLimit" grows the loop lag. "lagWarning" marks lag spikes in the run log.',
    docRu: 'Однопоточный цикл: задачи исполняются неблокирующими срезами; срез длиннее "sliceLimit" увеличивает лаг цикла. "lagWarning" помечает всплески лага в логе прогона.',
    params: {
      sliceLimit: p.int(undefined, undefined, 4000, ['Max non-blocking slice per task, µs', 'Максимальный неблокирующий срез на задачу, мкс']),
      lagWarning: p.int(undefined, undefined, 50000, ['Loop-lag threshold for the warning mark, µs', 'Порог лага цикла для пометки в логе, мкс']),
    },
  },
  {
    id: 'timeout-retry', category: 'queues', ports: ['in', 'out', 'dlq'],
    doc: 'Wraps an unreliable call: retries on timeout with "backoff" (+ "jitter"); exhausted tasks leave through the dlq port.',
    docRu: 'Обёртка ненадёжного вызова: повторяет по таймауту с "backoff" (+ "jitter"); исчерпанные задачи уходят через порт dlq.',
    params: {
      timeout: p.int(undefined, undefined, 200000, ['Per-attempt timeout, µs', 'Таймаут одной попытки, мкс']),
      retries: p.int(0, 20, 3, ['Retry attempts after the first failure', 'Число повторов после первой неудачи']),
      backoff: p.en(['fixed', 'exponential'], 'exponential', ['Delay growth: fixed or exponential', 'Рост задержки: fixed или exponential']),
      backoffBase: p.int(undefined, undefined, 50000, ['Base retry delay, µs', 'Базовая задержка повтора, мкс']),
      jitter: p.float(0, 1, 0.2, ['Random share added to the delay (0..1) — avoids thundering herds', 'Случайная добавка к задержке (0..1) — против thundering herd']),
    },
  },
  {
    id: 'load-balancer', category: 'system', ports: ['in', 'out'],
    doc: 'Fan-out across identical downstream stages: the "strategy" decides who takes the next task. Heterogeneous backends expose the cost of a bad strategy.',
    docRu: 'Раздача задач по однотипным нижележащим стадиям: "strategy" решает, кто возьмёт следующую задачу. Разнородные бэкенды обнажают цену неудачной стратегии.',
    params: {
      strategy: p.en(['round-robin', 'random', 'least-connections', 'ewma'], 'round-robin', ['Dispatch strategy: round-robin, random, least-connections, ewma', 'Стратегия раздачи: round-robin, random, least-connections, ewma']),
    },
  },
  {
    id: 'rate-limiter', category: 'queues', ports: ['in', 'out'],
    doc: 'Token bucket: passes at most "rps" on average, bursts up to "burst". Excess arrivals are rejected.',
    docRu: 'Token bucket: пропускает в среднем не более "rps", всплесками до "burst". Избыточные прибытия отклоняются.',
    params: {
      rps: p.float(0.1, 1_000_000, 100, ['Sustained pass rate, tasks/s', 'Устойчивая пропускная способность, задач/с']),
      burst: p.int(1, 1_000_000, 20, ['Bucket size for bursts', 'Размер ведра для всплесков']),
      strategy: p.en(['token-bucket'], 'token-bucket', ['Limiting algorithm (token-bucket)', 'Алгоритм ограничения (token-bucket)']),
    },
  },
  {
    id: 'cache', category: 'system', ports: ['in', 'out', 'miss'],
    doc: 'Read cache: hits serve at "hitLatency", misses go out through the miss port (the origin path) at "missLatency". Entries leave by "ttl" or explicit invalidation; "capacity" bounds memory.',
    docRu: 'Кэш чтения: попадания отдаются за "hitLatency", промахи уходят через порт miss (путь к источнику) за "missLatency". Записи выбывают по "ttl" или явной инвалидации; "capacity" ограничивает память.',
    params: {
      capacity: p.int(1, 1_000_000, 1024, ['Entries kept', 'Число хранимых записей']),
      ttl: p.int(undefined, undefined, 30_000_000, ['Entry time-to-live, µs', 'Время жизни записи, мкс']),
      hitLatency: p.int(undefined, undefined, 1000, ['Hit latency, µs', 'Задержка попадания, мкс']),
      missLatency: p.int(undefined, undefined, 100000, ['Miss (origin) latency, µs', 'Задержка промаха (источника), мкс']),
      invalidation: p.en(['ttl', 'explicit'], 'ttl', ['Entry eviction: ttl or explicit', 'Выбытие записей: ttl или explicit']),
    },
  },
  {
    id: 'database', category: 'system', ports: ['in', 'out', 'fail'],
    doc: 'Storage of "shards" × "replicas": writes commit per the "replication" mode, "serviceTime" is the per-operation cost. "keyDistribution" bends load toward hot shards; losing a replica through the fail port may lose async writes.',
    docRu: 'Хранилище из "shards" × "replicas": записи фиксируются по режиму "replication", "serviceTime" — цена одной операции. "keyDistribution" смещает нагрузку на «горячие» шарды; потеря реплики через порт fail может потерять асинхронные записи.',
    params: {
      shards: p.int(1, 1024, 4, ['Independent shards', 'Число независимых шардов']),
      replicas: p.int(1, 5, 2, ['Replicas per shard', 'Реплик на шард']),
      replication: p.en(['sync', 'async'], 'async', ['Write commit mode: sync (all replicas) or async', 'Режим фиксации записи: sync (все реплики) или async']),
      serviceTime: p.int(undefined, undefined, 50000, ['Per-operation service time, µs', 'Время одной операции, мкс']),
      keyDistribution: p.en(['uniform', 'zipf'], 'uniform', ['Key selection: uniform or zipf (hot keys)', 'Выбор ключа: uniform или zipf (горячие ключи)']),
    },
  },
  {
    id: 'circuit-breaker', category: 'system', ports: ['in', 'out', 'fail'],
    doc: 'Failure guard: trips open when the error rate over the trailing "window" passes "errorRateThreshold", fails fast while open, half-opens after "cooldown" and closes after "halfOpenProbes" good calls.',
    docRu: 'Предохранитель: размыкается, когда доля ошибок в скользящем окне "window" превышает "errorRateThreshold"; в разомкнутом состоянии отказывает мгновенно, после "cooldown" полуприоткрыт и закрывается после "halfOpenProbes" удачных вызовов.',
    params: {
      errorRateThreshold: p.float(0, 1, 0.5, ['Error share in the window that trips the breaker', 'Доля ошибок в окне, при которой размыкается предохранитель']),
      window: p.int(undefined, undefined, 10_000_000, ['Trailing error-rate window, µs', 'Скользящее окно оценки доли ошибок, мкс']),
      cooldown: p.int(undefined, undefined, 5_000_000, ['Open → half-open delay, µs', 'Пауза перед полуприкрытием, мкс']),
      halfOpenProbes: p.int(1, 100, 3, ['Successful probes required to close', 'Число удачных проб для замыкания']),
    },
  },
  {
    id: 'service', category: 'system', ports: ['in', 'out', 'fail'],
    doc: 'External dependency model: answers after "latency" and fails with "errorRate". Pair it with a circuit-breaker and timeout-retry to see the guard patterns work.',
    docRu: 'Модель внешней зависимости: отвечает через "latency", долю ошибок задаёт "errorRate". Подключайте вместе с circuit-breaker и timeout-retry, чтобы увидеть работу защитных шаблонов.',
    params: {
      latency: p.int(undefined, undefined, 200000, ['Response latency, µs', 'Задержка ответа, мкс']),
      errorRate: p.float(0, 1, 0.01, ['Share of failed responses (0..1)', 'Доля неуспешных ответов (0..1)']),
      dist: p.en(['constant', 'exponential'], 'exponential', ['Latency distribution', 'Распределение задержки']),
    },
  },
  {
    id: 'bounded-context', category: 'ddd', ports: [],
    doc: 'DDD sticker marking a bounded context: blocks declared after it belong to it (declaration order) — the same membership the context-isolation check enforces.',
    docRu: 'DDD-стикер ограниченного контекста: блоки, объявленные после него, принадлежат ему (порядок объявления) — на той же принадлежности построена проверка context-isolation.',
    params: {
      name: p.str('context', ['Context label', 'Подпись контекста']),
    },
  },
  {
    id: 'aggregate', category: 'ddd', ports: ['in', 'out'],
    doc: 'Consistency boundary: invariants hold inside it. "optimistic" concurrency retries conflicting writes up to "maxRetries" instead of failing.',
    docRu: 'Граница согласованности: инварианты держатся внутри неё. "optimistic"-конкуренция повторяет конфликтующие записи до "maxRetries" раз вместо отказа.',
    params: {
      optimistic: p.bool(true, ['Retry conflicting writes instead of failing them', 'Повторять конфликтующие записи вместо отказа']),
      maxRetries: p.int(0, 20, 3, ['Retry budget for conflicts', 'Бюджет повторов при конфликтах']),
    },
  },
  {
    id: 'domain-event', category: 'ddd', ports: ['in', 'out'],
    doc: 'Domain event sticker: a fact published by the aggregate; wires leaving it carry the fact downstream.',
    docRu: 'Стикер доменного события: факт, публикуемый агрегатом; исходящие провода несут его дальше.',
    params: {
      name: p.str('event', ['Event label', 'Подпись события']),
    },
  },
  {
    id: 'port', category: 'clean', ports: ['in', 'out'],
    doc: 'Clean-architecture port: the interface the application side depends on; adapters provide implementations behind it.',
    docRu: 'Порт чистой архитектуры: интерфейс, от которого зависит приложение; реализации за ним поставляют адаптеры.',
    params: {
      name: p.str('port', ['Port label', 'Подпись порта']),
    },
  },
  {
    id: 'adapter', category: 'clean', ports: ['in', 'out'],
    doc: 'Adapter implementing a port: "driving" drives the application (UI, CLI), "driven" is called by it (database, gateway). Swapping an adapter in front of the same port is the dependency-rule level move.',
    docRu: 'Адаптер-реализация порта: "driving" управляет приложением (UI, CLI), "driven" вызывается им (база, шлюз). Подмена адаптера перед тем же портом — ключевой ход уровня dependency-rule.',
    params: {
      name: p.str('adapter', ['Adapter label', 'Подпись адаптера']),
      direction: p.en(['driving', 'driven'], 'driving', ['driving drives the app, driven is called by it', 'driving — управляет приложением, driven — вызывается им']),
    },
  },
  {
    id: 'layer', category: 'clean', ports: ['in', 'out'],
    doc: 'Architecture layer at dependency level "level"; the dependency-rule check requires edges to point toward lower levels — inward, never outward.',
    docRu: 'Слой архитектуры с уровнем зависимостей "level"; проверка dependency-rule требует, чтобы рёбра шли в сторону меньших уровней — внутрь, никогда наружу.',
    params: {
      name: p.str('layer', ['Layer label', 'Подпись слоя']),
      level: p.int(0, 9, 0, ['Dependency level (0 = innermost)', 'Уровень зависимостей (0 — самый внутренний)']),
    },
  },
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
  /** § 12 core entity palettes (content/palettes/*.yaml) — the track's
   *  allowed block types are their union. */
  palettes: readonly string[];
}

export const CORE_TRACKS: readonly CoreTrackDecl[] = [
  { id: 'runtime', modes: ['concurrency', 'async', 'queues'], palettes: ['runtime'] },
  { id: 'system-design', modes: ['system'], palettes: ['system-design'] },
  { id: 'architecture', modes: ['ddd', 'clean'], palettes: ['architecture'] },
];

/** § 12 core entity palettes — catalog mirror of content/palettes/*.yaml
 *  (same pattern as blocks.yaml mirroring § 3). Authored subsets of the core
 *  20; a core level's types MUST be inside its track's union (§ 6 rule 5). */
export const CORE_PALETTES: Readonly<Record<string, readonly string[]>> = {
  runtime: ['source', 'sink', 'worker-pool', 'queue', 'mutex', 'event-loop', 'timeout-retry', 'database', 'service'],
  'system-design': ['source', 'sink', 'worker-pool', 'queue', 'load-balancer', 'cache', 'circuit-breaker', 'database', 'service'],
  architecture: [
    'source',
    'sink',
    'timeout-retry',
    'database',
    'service',
    'bounded-context',
    'aggregate',
    'domain-event',
    'port',
    'adapter',
    'layer',
  ],
};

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
