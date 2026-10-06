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

/** § 3 documentation fields (`doc` / `docRu`) — UI strings only, no engine semantics. */
export interface DeclDocs {
  /** EN: 1–2 sentences — purpose, typical use, port semantics (params: meaning + unit). */
  doc: string;
  /** RU mirror of `doc` — 1:1 in meaning. */
  docRu: string;
}

/** One `name: type range = default` cell of the § 3 table. */
export interface ParamDecl {
  type: BlockParamType;
  /** Inclusive bounds; int µs without an explicit range are unbounded (spec gives none). */
  min?: number;
  max?: number;
  /** enum values, `enum` type only. */
  values?: readonly string[];
  default: number | boolean | string;
  /** § 3 `doc`: meaning + unit (e.g. `tasks/s`, `µs`) — set for every core catalog param. */
  doc?: string;
  /** § 3 `docRu`: RU mirror of `doc` — 1:1 in meaning. */
  docRu?: string;
}

/** A param of the core catalog — `doc`/`docRu` present by construction (§ 3). */
export type DocumentedParamDecl = ParamDecl & DeclDocs;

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
  /** § 3 `doc`: purpose, typical use, port semantics — set for every core catalog type. */
  doc?: string;
  /** § 3 `docRu`: RU mirror of `doc` — 1:1 in meaning. */
  docRu?: string;
}

/** A core catalog type — `doc`/`docRu` on the type and every param (§ 3). */
export type CoreBlockDecl = Omit<BlockDecl, 'params'> & DeclDocs & {
  params: Readonly<Record<string, DocumentedParamDecl>>;
};

/** Param literal builders — the trailing `doc`/`docRu` pair is mandatory (§ 3 doc fields). */
const p = {
  int: (min: number | undefined, max: number | undefined, dflt: number, doc: string, docRu: string): DocumentedParamDecl => ({ type: 'int', min, max, default: dflt, doc, docRu }),
  float: (min: number | undefined, max: number | undefined, dflt: number, doc: string, docRu: string): DocumentedParamDecl => ({ type: 'float', min, max, default: dflt, doc, docRu }),
  str: (dflt: string, doc: string, docRu: string): DocumentedParamDecl => ({ type: 'string', default: dflt, doc, docRu }),
  bool: (dflt: boolean, doc: string, docRu: string): DocumentedParamDecl => ({ type: 'bool', default: dflt, doc, docRu }),
  en: (values: string[], dflt: string, doc: string, docRu: string): DocumentedParamDecl => ({ type: 'enum', values, default: dflt, doc, docRu }),
} as const;

/** Exactly the 20 core types of § 3 — the closed core catalog. */
export const CORE_BLOCKS: readonly CoreBlockDecl[] = [
  { id: 'source', category: 'concurrency', ports: ['out'], doc: 'Generates task traffic into the graph and stamps task meta (`key`, `write`, `blockingUs`). Place it at the left edge of the scenario: its single `out` port feeds the first processing block, and downstream backpressure stalls generation.', docRu: 'Генерирует поток задач в граф и проставляет meta задач (`key`, `write`, `blockingUs`). Размещается на левом краю сценария: единственный порт `out` питает первый блок обработки, а backpressure снизу останавливает генерацию.', params: {
    rate: p.float(0.1, 100000, 10, 'Task arrival rate, tasks/s.', 'Скорость прихода задач, tasks/s.'),
    pattern: p.en(['constant', 'poisson', 'burst', 'ramp'], 'constant', 'Inter-arrival pattern: `constant`, `poisson`, `burst` or `ramp`.', 'Закон интервалов между задачами: `constant`, `poisson`, `burst` или `ramp`.'),
    burstSize: p.int(1, 10000, 10, 'Tasks generated per burst tick (`burst` pattern), tasks.', 'Число задач за один такт пачки (шаблон `burst`), задач.'),
    taskCount: p.int(0, 10_000_000, 1000, 'Total tasks generated before the source stops, tasks.', 'Всего задач, после которых источник останавливается, задач.'),
    key: p.str('', 'Record key stamped as `meta.key` on every task; empty string — no stamp.', 'Ключ записи, проставляемый как `meta.key` каждой задаче; пустая строка — без метки.'),
    writeShare: p.float(0, 1, 0, 'Share of tasks marked `meta.write` (read/write mix), 0..1.', 'Доля задач с меткой `meta.write` (смесь чтений и записей), 0..1.'),
    blockingShare: p.float(0, 1, 0, 'Share of tasks stamped `meta.blockingUs` with a synchronous call, 0..1.', 'Доля задач с меткой `meta.blockingUs` о синхронном вызове, 0..1.'),
    blockingUs: p.int(1, 10_000_000, 1_000_000, 'Duration of the stamped synchronous call, µs.', 'Длительность проставляемого синхронного вызова, µs.'),
  } },
  { id: 'sink', category: 'concurrency', ports: ['in'], doc: 'Terminal consumer: takes a task off the graph, records its latency from `createdAt` to now and completes it. Every pipeline ends in a sink; the `in` port merges all incoming edges.', docRu: 'Терминальный потребитель: снимает задачу с графа, фиксирует её задержку от `createdAt` до текущего момента и завершает её. Каждый конвейер заканчивается sink; порт `in` сливает все входящие рёбра.', params: {} },
  { id: 'worker-pool', category: 'concurrency', ports: ['in', 'out', 'fail'], doc: 'A pool of `workers` execution units, each handling one task at a time — the standard way to add parallelism before a queue or a service. Finished tasks leave on `out`, tasks whose service failed go to `fail` (0..1 edge).', docRu: 'Пул из `workers` единиц выполнения, каждая обрабатывает по одной задаче за раз — стандартный способ добавить параллелизм перед очередью или сервисом. Завершённые задачи уходят на `out`, задачи со сбоем обслуживания — на `fail` (0..1 ребро).', params: {
    workers: p.int(1, 1024, 4, 'Execution units in the pool, units.', 'Единиц выполнения в пуле, шт.'),
    dist: p.en(['constant', 'uniform', 'exponential', 'bimodal'], 'constant', 'Service-time distribution: `constant`, `uniform`, `exponential` or `bimodal`.', 'Распределение времени обслуживания: `constant`, `uniform`, `exponential` или `bimodal`.'),
    mean: p.int(undefined, undefined, 100000, 'Mean service time per task, µs.', 'Среднее время обслуживания задачи, µs.'),
    spread: p.int(undefined, undefined, 0, 'Spread around the mean for `uniform` and `bimodal`, µs.', 'Разброс вокруг среднего для `uniform` и `bimodal`, µs.'),
  } },
  { id: 'queue', category: 'queues', ports: ['in', 'out'], doc: 'Bounded FIFO buffer — the block where `queue_depth` and `drop_rate` live. Put it before a worker pool or service to absorb bursts; `overflow` decides what happens when the buffer is full.', docRu: 'Ограниченный FIFO-буфер — блок, где живут `queue_depth` и `drop_rate`. Ставится перед пулом воркеров или сервисом, чтобы поглощать всплески; `overflow` определяет поведение при переполнении.', params: {
    capacity: p.int(0, 1_000_000, 64, 'Buffer capacity, tasks.', 'Ёмкость буфера, задач.'),
    overflow: p.en(['block', 'drop-new', 'drop-tail', 'fail'], 'block', 'Policy when full: `block` (backpressure), `drop-new`, `drop-tail` or `fail`.', 'Политика при переполнении: `block` (backpressure), `drop-new`, `drop-tail` или `fail`.'),
  } },
  { id: 'channel', category: 'concurrency', ports: ['in', 'out'], doc: 'Rendezvous or buffered channel between two stages that never drops tasks. With `capacity = 0` sender and receiver meet at the same instant; a buffered channel behaves like a queue with `overflow: block`.', docRu: 'Канал (rendezvous или буферизованный) между двумя стадиями, который никогда не теряет задачи. При `capacity = 0` отправитель и получатель встречаются в один момент; буферизованный канал ведёт себя как очередь с `overflow: block`.', params: {
    capacity: p.int(0, 1_000_000, 0, 'Buffer slots: 0 — rendezvous, above 0 — buffered with backpressure when full, tasks.', 'Слотов буфера: 0 — rendezvous, больше 0 — буфер с backpressure при заполнении, задач.'),
  } },
  { id: 'mutex', category: 'concurrency', ports: ['in', 'out'], doc: 'Exclusive lock: a task acquires it, holds for `holdTime` µs and releases — use it to serialize access to a shared record. Waiters are served by `fairness`, multiple `out` edges keep crossed AB-BA streams on their own paths, and a wait cycle ends the run with status `deadlock`.', docRu: 'Эксклюзивная блокировка: задача захватывает её, удерживает `holdTime` µs и отпускает — используется для сериализации доступа к общей записи. Ожидающие обслуживаются по `fairness`, несколько рёбер `out` сохраняют маршруты скрещённых AB-BA потоков, а цикл ожидания завершает запуск статусом `deadlock`.', params: {
    holdTime: p.int(undefined, undefined, 50000, 'Time the lock is held per task, µs.', 'Время удержания блокировки одной задачей, µs.'),
    fairness: p.en(['fifo', 'priority'], 'fifo', 'Wait-queue order: `fifo` — by arrival, `priority` — highest `meta.priority` first.', 'Порядок очереди ожидания: `fifo` — по приходу, `priority` — сначала с большим `meta.priority`.'),
  } },
  { id: 'event-loop', category: 'async', ports: ['in', 'out'], doc: 'A single-threaded loop running tasks in slices of `sliceLimit` µs — the model of asyncio- and Node-style concurrency. A blocking synchronous call (`meta.blockingUs`) stalls the whole loop, and the stall shows in `event_loop_lag`.', docRu: 'Однопоточный цикл, выполняющий задачи слайсами по `sliceLimit` µs — модель асинхронности в стиле asyncio и Node. Блокирующий синхронный вызов (`meta.blockingUs`) останавливает весь цикл, и простой виден по `event_loop_lag`.', params: {
    sliceLimit: p.int(undefined, undefined, 4000, 'Max time a task runs before yielding, µs.', 'Максимальное время выполнения задачи перед уступкой, µs.'),
    lagWarning: p.int(undefined, undefined, 50000, 'Event-loop lag threshold for the warning event, µs.', 'Порог задержки цикла для события предупреждения, µs.'),
  } },
  { id: 'timeout-retry', category: 'queues', ports: ['in', 'out', 'dlq'], doc: 'Wraps a downstream call with a deadline and retries: a call that misses `timeout` µs is re-attempted with backoff, and tasks with exhausted retries leave via `dlq`. Wrap a `service` or `database` edge whose failures should not propagate.', docRu: 'Оборачивает вызов снизу дедлайном и повторами: вызов, не уложившийся в `timeout` µs, повторяется с backoff, а задачи с исчерпанными повторами уходят через `dlq`. Оборачивается ребро к `service` или `database`, чьи сбои не должны распространяться.', params: {
    timeout: p.int(undefined, undefined, 200000, 'Deadline of one attempt, µs.', 'Дедлайн одной попытки, µs.'),
    retries: p.int(0, 20, 3, 'Re-attempts after the first try; total attempts = `retries` + 1, count.', 'Повторов после первой попытки; всего попыток = `retries` + 1, шт.'),
    backoff: p.en(['fixed', 'exponential'], 'exponential', 'Delay schedule between attempts: `fixed` or `exponential`.', 'Закон пауз между попытками: `fixed` или `exponential`.'),
    backoffBase: p.int(undefined, undefined, 50000, 'Base delay between attempts — constant for `fixed`, doubling per attempt for `exponential`, µs.', 'Базовая пауза между попытками — постоянная для `fixed`, удваивается с каждой попыткой для `exponential`, µs.'),
    jitter: p.float(0, 1, 0.2, 'Random jitter fraction added to the backoff delay, 0..1.', 'Доля случайного джиттера, добавляемая к паузе backoff, 0..1.'),
  } },
  { id: 'load-balancer', category: 'system', ports: ['in', 'out'], doc: 'Spreads tasks over N backend edges: `out` fans out to ≥ 2 edges and each task goes to exactly one backend. Put it before heterogeneous services or queues and compare how strategies change queue depth and latency.', docRu: 'Распределяет задачи по N рёбрам бэкендов: `out` разветвляется на ≥ 2 рёбер и каждая задача попадает ровно одному бэкенду. Ставится перед разнородными сервисами или очередями; сравнение стратегий показывает влияние на глубину очередей и задержки.', params: {
    strategy: p.en(['round-robin', 'random', 'least-connections', 'ewma'], 'round-robin', 'Routing strategy: `round-robin`, `random`, `least-connections` or `ewma`.', 'Стратегия маршрутизации: `round-robin`, `random`, `least-connections` или `ewma`.'),
  } },
  { id: 'rate-limiter', category: 'queues', ports: ['in', 'out'], doc: 'Token bucket admission control: passes `rps` tasks per second with bursts up to `burst`, excess tasks wait — the limiter never drops. Use it to model client-side throttling or an API quota.', docRu: 'Ограничитель на основе token bucket: пропускает `rps` задач в секунду с пачками до `burst`, избыточные задачи ждут — ограничитель никогда не сбрасывает. Моделирует троттлинг на клиенте или квоту API.', params: {
    rps: p.float(0.1, 1_000_000, 100, 'Sustained token refill rate, tasks/s.', 'Постоянная скорость пополнения токенов, tasks/s.'),
    burst: p.int(1, 1_000_000, 20, 'Bucket size — the allowed burst, tasks.', 'Размер бакета — допустимая пачка, задач.'),
    strategy: p.en(['token-bucket'], 'token-bucket', 'Algorithm; the core catalog defines `token-bucket` only.', 'Алгоритм; ядро каталога определяет только `token-bucket`.'),
  } },
  { id: 'cache', category: 'system', ports: ['in', 'out', 'miss'], doc: 'Bounded key-value cache in front of an origin, usually a `database`: hits answer on `out` after `hitLatency`, misses route to `miss` and answer when the origin returns. Writes pass through to the origin, and `ttl` or `explicit` control invalidation — `staleness` and `cache_hit_ratio` live here.', docRu: 'Ограниченный кэш ключ-значение перед источником, обычно `database`: попадания отвечают на `out` через `hitLatency`, промахи уходят на `miss` и отвечают по возврату из источника. Записи проходят к источнику, инвалидация управляется `ttl` или `explicit` — здесь живут `staleness` и `cache_hit_ratio`.', params: {
    capacity: p.int(1, 1_000_000, 1024, 'Max cached entries, records.', 'Максимум записей в кэше, шт.'),
    ttl: p.int(undefined, undefined, 30_000_000, 'Entry lifetime before silent expiry, µs.', 'Время жизни записи до тихого истечения, µs.'),
    hitLatency: p.int(undefined, undefined, 1000, 'Answer delay on a cache hit, µs.', 'Задержка ответа при попадании в кэш, µs.'),
    missLatency: p.int(undefined, undefined, 100000, 'Answer delay on a miss after the origin returns, µs.', 'Задержка ответа при промахе после возврата из источника, µs.'),
    invalidation: p.en(['ttl', 'explicit'], 'ttl', 'Expiry policy: `ttl` — by age, `explicit` — by a `domain-event`.', 'Политика инвалидации: `ttl` — по возрасту, `explicit` — по доменному событию.'),
  } },
  { id: 'database', category: 'system', ports: ['in', 'out', 'fail'], doc: 'Sharded replicated record store — the system-design stand-in for a real database. Reads and writes take `serviceTime` µs, `replication` decides when a write is acknowledged — that is what `lost-write` violations and `staleness` are measured against. Operations on an unavailable shard or replica leave on `fail`.', docRu: 'Шардированное реплицированное хранилище записей — замена настоящей базы данных в системном дизайне. Чтение и запись занимают `serviceTime` µs, `replication` определяет момент подтверждения записи — отсюда берутся нарушения `lost-write` и метрика `staleness`. Операции с недоступным шардом или репликой уходят на `fail`.', params: {
    shards: p.int(1, 1024, 4, 'Key partitions, shards.', 'Партиций по ключу, шардов.'),
    replicas: p.int(1, 5, 2, 'Replicas per shard, units.', 'Реплик на шард, шт.'),
    replication: p.en(['sync', 'async'], 'async', 'Write acknowledgement: `sync` — after all live replicas apply, `async` — the leader acks first.', 'Подтверждение записи: `sync` — после применения всеми живыми репликами, `async` — лидер подтверждает сразу.'),
    serviceTime: p.int(undefined, undefined, 50000, 'Time of one read or write operation, µs.', 'Время одной операции чтения или записи, µs.'),
    keyDistribution: p.en(['uniform', 'zipf'], 'uniform', 'Key spread over shards: `uniform` or `zipf` (hot shards).', 'Распределение ключей по шардам: `uniform` или `zipf` (горячие шарды).'),
  } },
  { id: 'circuit-breaker', category: 'system', ports: ['in', 'out', 'fail'], doc: 'Wraps an unreliable dependency: trips on the trailing error rate, fails fast while open and probes the dependency through `half-open`. Place it on the edge to a `service` or `database`; failed-fast tasks leave on `fail` without reaching the dependency.', docRu: 'Оборачивает ненадёжную зависимость: разрывает цепь вызовов по скользящей доле ошибок, быстро отвечает отказом в открытом состоянии и проверяет зависимость через `half-open`. Ставится на ребре к `service` или `database`; быстро отклонённые задачи уходят на `fail`, не доходя до зависимости.', params: {
    errorRateThreshold: p.float(0, 1, 0.5, 'Trailing error rate that trips the breaker open, 0..1.', 'Скользящая доля ошибок, разрывающая цепь, 0..1.'),
    window: p.int(undefined, undefined, 10_000_000, 'Trailing window the error rate is computed over, µs.', 'Скользящее окно, по которому считается доля ошибок, µs.'),
    cooldown: p.int(undefined, undefined, 5_000_000, 'Time the breaker stays open before `half-open`, µs.', 'Время открытого состояния до `half-open`, µs.'),
    halfOpenProbes: p.int(1, 100, 3, 'Probe tasks let through in `half-open` before closing, count.', 'Пробных задач, пропускаемых в `half-open` перед закрытием, шт.'),
  } },
  { id: 'service', category: 'system', ports: ['in', 'out', 'fail'], doc: 'External dependency with a latency distribution and an error rate — the classic upstream whose unreliability a level is about. Successful responses leave on `out` and failures on `fail`; a `service-down` fault makes every call fail.', docRu: 'Внешняя зависимость с распределением задержки и долей ошибок — классический upstream, ненадёжность которого и исследует уровень. Успешные ответы уходят на `out`, сбои — на `fail`; отказ `service-down` роняет каждый вызов.', params: {
    latency: p.int(undefined, undefined, 200000, 'Response latency — `exponential` mean or `constant` value, µs.', 'Задержка ответа — среднее `exponential` или константа `constant`, µs.'),
    errorRate: p.float(0, 1, 0.01, 'Probability a call fails, 0..1.', 'Вероятность сбоя вызова, 0..1.'),
    dist: p.en(['constant', 'exponential'], 'exponential', 'Latency distribution: `constant` or `exponential`.', 'Распределение задержки: `constant` или `exponential`.'),
  } },
  { id: 'bounded-context', category: 'ddd', ports: [], doc: 'Groups domain blocks into a bounded context — the unit the `context-isolation` check reasons about. It has no ports: place it among the blocks it names, and cross-context traffic must go through `domain-event` or `port`.', docRu: 'Группирует доменные блоки в ограниченный контекст — единицу, о которой рассуждает проверка `context-isolation`. Портов нет: размещается среди объединяемых блоков, а трафик между контекстами обязан проходить через `domain-event` или `port`.', params: {
    name: p.str('context', 'Context name shown on the canvas and in check reports, text.', 'Имя контекста на холсте и в отчётах проверок, текст.'),
  } },
  { id: 'aggregate', category: 'ddd', ports: ['in', 'out'], doc: 'Serializes record writes through one consistency boundary with optimistic locking — the way to keep an invariant while updates race. Conflicts retry up to `maxRetries`, a commit stamps `meta.writeApplied`, and exhausted retries leave on `fail`.', docRu: 'Сериализует записи через единую границу консистентности с оптимистической блокировкой — способ сохранить инвариант при гонках обновлений. Конфликты повторяются до `maxRetries`, коммит ставит метку `meta.writeApplied`, исчерпанные повторы уходят на `fail`.', params: {
    optimistic: p.bool(true, 'Locking mode: `true` — optimistic version checks, `false` — pessimistic internal mutex.', 'Режим блокировок: `true` — оптимистическая проверка версий, `false` — пессимистическая внутренняя блокировка.'),
    maxRetries: p.int(0, 20, 3, 'Version-conflict retries before giving up, count.', 'Повторов при конфликте версий до отказа, шт.'),
  } },
  { id: 'domain-event', category: 'ddd', ports: ['in', 'out'], doc: 'Routes a domain event between bounded contexts — the legal cross-context path. Tasks pass through unchanged but marked `kind: domain-event`, and the same task may carry `meta.invalidate` to a `cache`.', docRu: 'Маршрутизирует доменное событие между ограниченными контекстами — легальный межконтекстный путь. Задачи проходят без изменений, но с меткой `kind: domain-event`; та же задача может нести `meta.invalidate` для кэша.', params: {
    name: p.str('event', 'Event name shown on the canvas, text.', 'Имя события на холсте, текст.'),
  } },
  { id: 'port', category: 'clean', ports: ['in', 'out'], doc: 'A consumer-owned contract — the seam a domain block depends on instead of a concrete technology. `dependency-rule` requires edges to run `adapter` → `port` → domain, and the block forwards tasks unchanged.', docRu: 'Контракт, принадлежащий потребителю, — шов, на который доменный блок опирается вместо конкретной технологии. Проверка `dependency-rule` требует направления `adapter` → `port` → домен; блок пропускает задачи без изменений.', params: {
    name: p.str('port', 'Port name shown on the canvas, text.', 'Имя порта на холсте, текст.'),
  } },
  { id: 'adapter', category: 'clean', ports: ['in', 'out'], doc: 'Implements a `port` on some technology — database, message bus or another service. `direction: driving` initiates use cases, `driven` serves them, and `dependency-rule` allows only `adapter` → `port` edges.', docRu: 'Реализует `port` на некоторой технологии — база данных, шина сообщений или другой сервис. `direction: driving` инициирует use case, `driven` обслуживает их; проверка `dependency-rule` разрешает только рёбра `adapter` → `port`.', params: {
    name: p.str('adapter', 'Adapter name shown on the canvas, text.', 'Имя адаптера на холсте, текст.'),
    direction: p.en(['driving', 'driven'], 'driving', 'Role: `driving` — initiates use cases, `driven` — serves them.', 'Роль: `driving` — инициирует use case, `driven` — обслуживает их.'),
  } },
  { id: 'layer', category: 'clean', ports: ['in', 'out'], doc: 'Marks a clean-architecture layer with its `level`: a layer may depend only on lower levels (`dependency-rule`). The block is transparent to tasks and forwards them unchanged.', docRu: 'Помечает слой чистой архитектуры его уровнем `level`: слой может зависеть только от более низких уровней (`dependency-rule`). Блок прозрачен для задач и пропускает их без изменений.', params: {
    name: p.str('layer', 'Layer name shown on the canvas, text.', 'Имя слоя на холсте, текст.'),
    level: p.int(0, 9, 0, 'Layer height: an edge may only point to a smaller level, 0..9.', 'Высота слоя: ребро может указывать только на меньший уровень, 0..9.'),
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

/** The 2 core check rules with their declared params (§ 7). `doc`/`docRu` are a § 3
 *  catalog feature — check-rule params carry their meaning in the § 7 prose. */
export const CORE_CHECK_RULES: readonly CheckRuleDecl[] = [
  { id: 'dependency-rule', params: {} },
  {
    id: 'context-isolation',
    params: {
      maxCrossCallsPerUseCase: { type: 'int', default: 2 },
      minContexts: { type: 'int', default: 0 },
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
