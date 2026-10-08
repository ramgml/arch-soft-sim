// Per-level hint box text — "how to win" lines derived from docs/levels.md
// win criteria / failure effects, one EN + one RU variant per level
// (bilingual hints, task 42). Sandbox has none.
import type { Locale } from './i18n';

export interface LevelHint {
  en: string;
  ru: string;
}

export const LEVEL_HINTS: Record<string, LevelHint> = {
  'sequential-processing': {
    en: 'One worker: keep utilization below 1 — make rate × mean < 1 (e.g. 5 tasks/s at 100 µs·10⁵ service). All 1000 tasks then complete with p95 ≤ 60 s.',
    ru: 'Один воркер: держите утилизацию ниже 1 — rate × mean < 1 (например, 5 задач/с при времени обслуживания 100 µs·10⁵). Тогда все 1000 задач завершатся с p95 ≤ 60 с.',
  },
  'worker-pool': {
    en: 'Parallelism beats the queue: raise `workers` (16+) so the pool drains 1000 tasks within the 10 s bound at throughput ≥ 100/s.',
    ru: 'Параллелизм сильнее очереди: поднимите `workers` (16+), чтобы пул разобрал 1000 задач за отведённые 10 с при throughput ≥ 100/с.',
  },
  'races-and-locks': {
    en: 'Concurrent read-modify-write loses updates (invariant_violations > 0). Serialize counter updates: insert a `mutex` between the pool and the database so all 1000 increments land.',
    ru: 'Конкурентные «прочитай-измени-запиши» теряют обновления (invariant_violations > 0). Сериализуйте обновления счётчика: вставьте `mutex` между пулом и базой данных, чтобы все 1000 инкрементов дошли.',
  },
  'queues-backpressure': {
    en: 'Bursts ×5 overflow a drop-tail queue. Switch `overflow` to `block` (and size `capacity` ≥ 64) so nothing is dropped: drop_rate == 0.',
    ru: 'Всплески ×5 переполняют очередь drop-tail. Переключите `overflow` на `block` (и задайте `capacity` ≥ 64), чтобы ничего не терялось: drop_rate == 0.',
  },
  'event-loop': {
    en: 'Blocking sync calls stall the loop. Set `blocking-share` to 0 so event_loop_lag stays ≤ 50 ms at 200 rps.',
    ru: 'Блокирующие синхронные вызовы останавливают цикл. Установите `blocking-share` в 0, чтобы event_loop_lag держался ≤ 50 мс при 200 rps.',
  },
  'deadlock-starvation': {
    en: 'The two streams take the mutexes in opposite orders (AB-BA deadlock). Rewire stream B to cross them in the SAME order as A (pool-b → mutex-a → mutex-b → snk-b); the run must complete (not deadlock) with p99 ≤ 5 ms.',
    ru: 'Два потока берут мьютексы в противоположном порядке (AB-BA deadlock). Пересоедините поток B, чтобы он проходил мьютексы в ТОМ ЖЕ порядке, что и A (pool-b → mutex-a → mutex-b → snk-b); прогон должен завершиться (не deadlock) с p99 ≤ 5 мс.',
  },
  'timeouts-retries-dlq': {
    en: 'The backend fails ~10% of calls. Keep the retry loop wired (svc fail → timeout-retry in) so drop_rate == 0, and make sure exhausted tasks dead-letter: dlq_count ≥ 95.',
    ru: 'Бэкенд падает примерно на 10% вызовов. Сохраните контур повторов (svc fail → timeout-retry in), чтобы drop_rate == 0, и убедитесь, что исчерпанные задачи уходят в DLQ: dlq_count ≥ 95.',
  },
  'load-balancing': {
    en: 'Four heterogeneous backends sit behind one balancer, each behind its own queue. At the authored 60 tasks/s even the 80 ms backend keeps up and queue depth stays bounded — raise `rate` and the round-robin hot spot shows up as queue depth and p95 latency (the S1 trap). Try `strategy: least-connections` or more `workers`.',
    ru: 'Четыре разнородных бэкенда стоят за одним балансировщиком, каждый со своей очередью. При заданных 60 задач/с справляется даже бэкенд с 80 мс, и глубина очередей ограничена — поднимите `rate`, и горячая точка round-robin проявится как глубина очереди и p95 (ловушка S1). Попробуйте `strategy: least-connections` или больше `workers`.',
  },
  'cache-heat': {
    en: 'One hot key at 200 reads/s. Cold-start misses pile up on the origin path until the cache heats; after that cache_hit_ratio → 1 and staleness stays under the write gap. Shrink `ttl` to watch the cache go cold and the miss queue fill again.',
    ru: 'Один горячий ключ на 200 чтений/с. Промахи холодного старта копятся на пути к источнику, пока кэш не прогреется; после этого cache_hit_ratio → 1, а staleness остаётся ниже интервала записи. Уменьшите `ttl`, чтобы увидеть, как кэш остывает, а очередь промахов снова растёт.',
  },
  'circuit-breaker-trip': {
    en: 'The dependency goes down at 1 s and recovers at 2.5 s. The breaker trips on the failure window, fails fast while open, half-opens on cooldown and closes after three good probes — the trip and the recovery are visible as breaker state in the run inspector.',
    ru: 'Зависимость падает на 1 с и восстанавливается на 2,5 с. Автомат срабатывает на окне ошибок, быстро отклоняет вызовы, пока открыт, полуоткрывается после паузы и закрывается после трёх удачных проб — срабатывание и восстановление видны как состояние автомата в инспекторе прогона.',
  },
  caching: {
    en: 'Writes served from the cache never reach the origin, so staleness grows past the ttl budget. Route the write stream to the Origin database (delete the `src-w → cache` edge, wire `src-w → Origin`) so every write commits at the origin: cache_hit_ratio stays ≥ 0.8, p95 ≤ 100000, staleness ≤ ttl. (A shorter `ttl` also bounds staleness — at the cost of the hit ratio.)',
    ru: 'Записи, обслуженные из кэша, никогда не доходят до источника, поэтому staleness растёт сверх бюджета ttl. Направьте поток записи в базу данных Origin (удалите ребро `src-w → cache`, соедините `src-w → Origin`), чтобы каждая запись фиксировалась в источнике: cache_hit_ratio остаётся ≥ 0.8, p95 ≤ 100000, staleness ≤ ttl. (Более короткий `ttl` тоже ограничивает staleness — ценой доли попаданий.)',
  },
  'sharding-replication': {
    en: 'The failover drops replica 1 of shard 0 while the writes keep flowing. Under `zipf` each write draws its shard from the run — writes keep landing on the lost replica and every one is a lost write (invariant_violations > 0). Pin the shard key with `key-distribution: uniform` so the record writes stay off the failed shard: invariant_violations == 0 at throughput ≥ 3000.',
    ru: 'При failover теряется реплика 1 шарда 0, а записи продолжают идти. При `zipf` каждая запись выбирает шард по значению — записи продолжают попадать на потерянную реплику, и каждая из них теряется (invariant_violations > 0). Закрепите ключ шардирования через `key-distribution: uniform`, чтобы записи шли мимо упавшего шарда: invariant_violations == 0 при throughput ≥ 3000.',
  },
  'cascading-failure': {
    en: 'The dependency is down for 30 s; during the outage error_rate ≤ 0.05 and utilization ≤ 0.95 must hold. Size the bulkhead (`workers` ≥ 2) so the pool is not saturated, and shrink the breaker `window` so its trailing error rate actually sees the outage — a 60 s window dilutes it with pre-outage successes, the breaker stays closed, and every call burns a pool unit on the dead dependency.',
    ru: 'Зависимость лежит 30 с; во время простоя должны выполняться error_rate ≤ 0.05 и utilization ≤ 0.95. Правильно задайте bulkhead (`workers` ≥ 2), чтобы пул не насыщался, и уменьшите окно `window` у автомата, чтобы его скользящая доля ошибок увидела аварию — окно в 60 с разбавляет её успехами до аварии, автомат остаётся закрытым, и каждый вызов сжигает единицу пула на мёртвую зависимость.',
  },
  'consistency-cap': {
    en: 'Pick the contract with `strat`. sync (linearizable): staleness == 0 — writes reject on the isolated minority during the partition and availability visibly drops. async (eventual): availability ≥ 0.99 with staleness ≤ 5000000 — the request stream survives the split at the price of a consistency window.',
    ru: 'Выберите контракт через `strat`. sync (линеаризуемый): staleness == 0 — записи отклоняются на изолированном меньшинстве во время партиции, и доступность заметно падает. async (eventual): availability ≥ 0.99 при staleness ≤ 5000000 — поток запросов переживает раскол ценой окна согласованности.',
  },
  'bounded-contexts': {
    en: 'All 20 flow stickers sit in one shared kernel — `context-isolation` fails `minContexts` = 3. Group them into ≥ 3 bounded contexts and connect the contexts only through `domain-event` / `port` blocks (a use case may cross at most 2 context boundaries).',
    ru: 'Все 20 стикеров потока сидят в одном shared kernel — `context-isolation` не выполняет `minContexts` = 3. Разбейте их на ≥ 3 ограниченных контекста и соединяйте контексты только через блоки `domain-event` / `port` (юз-кейс может пересекать не более 2 границ контекстов).',
  },
  'aggregates-invariants': {
    en: 'The legacy edits bypass the Order aggregate and lose updates on the total (invariant_violations > 0). Route EVERY edit through the aggregate boundary so its invariant is protected: invariant_violations == 0.',
    ru: 'Правки из легаси обходят агрегат Order и теряют обновления итога (invariant_violations > 0). Проведите КАЖДУЮ правку через границу агрегата, чтобы его инвариант был защищён: invariant_violations == 0.',
  },
  'ports-adapters': {
    en: 'The level-start wiring calls outward — `dependency-rule` lists the edges (domain → port, port → adapter). Flip the Variant toggle to `InMemoryAdapter`: the driven adapter moves in front of the same OrdersRepo port, the dependency turns inward and the database leaves with the old binding — 0 violations and invariant_violations == 0, domain blocks untouched.',
    ru: 'Начальная разводка уровня зовёт наружу — `dependency-rule` перечисляет рёбра (domain → port, port → adapter). Переключите вариант на `InMemoryAdapter`: ведомый адаптер встаёт перед тем же портом OrdersRepo, зависимость разворачивается внутрь, а база данных уходит со старой привязкой — 0 нарушений и invariant_violations == 0, блоки домена не тронуты.',
  },
  'dependency-rule': {
    en: 'Three edges point against the allowed direction (a domain → port call, a port → adapter call, a layer depending upward). Re-route everything inward/downward — `dependency-rule` must report 0 violating edges.',
    ru: 'Три ребра направлены против разрешённого направления (вызов domain → port, вызов port → adapter, слой зависит вверх). Перенаправьте всё внутрь и вниз — `dependency-rule` должен сообщить о 0 нарушающих рёбрах.',
  },
  'anti-corruption-layer': {
    en: 'The ACL feeds the Payments aggregate directly — `context-isolation` lists the edge. Meet the other context through the published language: route the call via the PaymentRequested `domain-event` so invariant_violations == 0 at 200 rps.',
    ru: 'ACL напрямую питает агрегат Payments — `context-isolation` перечисляет это ребро. Встречайте другой контекст через опубликованный язык: направьте вызов через доменное событие PaymentRequested, чтобы invariant_violations == 0 при 200 rps.',
  },
  // agent-lab extension pack (§ 8) — keyed by the global level id
  'agent-lab/agent-basics': {
    en: 'One LangChain agent (a single AgentExecutor loop): keep utilization below 1 — rate × agent step time < 1 (10 tasks/s at 100 ms). All 1000 tasks then complete with p95 ≤ 60 s.',
    ru: 'Один агент LangChain (один цикл AgentExecutor): держите утилизацию ниже 1 — rate × время шага агента < 1 (10 задач/с при 100 мс). Тогда все 1000 задач завершатся с p95 ≤ 60 с.',
  },
  'agent-lab/graph-flow': {
    en: 'Blocking tool calls stall the LangGraph flow (1% × 1e6 µs saturates the loop: lag ≫ 50 ms). Set `blocking-share` to 0 so event_loop_lag stays ≤ 50 ms at 200 rps.',
    ru: 'Блокирующие вызовы инструментов останавливают граф LangGraph (1% × 1e6 µs насыщает цикл: lag ≫ 50 мс). Установите `blocking-share` в 0, чтобы event_loop_lag держался ≤ 50 мс при 200 rps.',
  },
  'agent-lab/crew-scaling': {
    en: 'Three role agents at 100 ms per LLM step cap the crew at 30 tasks/s — the 10 s bound hits first. Cut `step-time` (≤ 25 ms, a faster model tier) so the crew drains all 1000 tasks: throughput ≥ 100/s.',
    ru: 'Три агента-роли по 100 мс на шаг LLM ограничивают команду 30 задач/с — первым срабатывает предел в 10 с. Сократите `step-time` (≤ 25 мс, более быстрая модель), чтобы команда разобрала все 1000 задач: throughput ≥ 100/с.',
  },
  'agent-lab/handoff-pipeline': {
    en: 'Planner → handoff queue → crew. At the authored rates the single planner (10 steps/s) keeps up and the 200-task budget lands inside the 60 s p95. Raise `rate` past 10 to watch the planner become the bottleneck while the queue (overflow: block) absorbs the burst.',
    ru: 'Планировщик → очередь передач → команда. При заданных темпах одного планировщика (10 шагов/с) хватает, и бюджет в 200 задач укладывается в p95 60 с. Поднимите `rate` выше 10, чтобы увидеть, как планировщик становится узким местом, а очередь (overflow: block) поглощает всплеск.',
  },
};

// ---- pack extension seam (§ 8) ---------------------------------------------

// Pack hints (task 83: «LEVEL_HINTS расширяем для паков»): the built-in table
// above is the core contract and cannot grow with every pack — packs (bundled
// or imported at runtime) register their own per-level pairs here, keyed by the
// global `<packId>/<levelId>` id, and the lookup serves registered hints over
// the built-ins. Registration is idempotent (last write wins), so a pack's UI
// re-registering after a reload is harmless.
const registered: Record<string, LevelHint> = {};

/** Registers pack-level hint pairs (the visualizers' registerVisualizer precedent). */
export function registerLevelHints(hints: Record<string, LevelHint>): void {
  Object.assign(registered, hints);
}

/** Drops registered hints (pack removal / test teardown). */
export function unregisterLevelHints(levelIds: readonly string[]): void {
  for (const id of levelIds) delete registered[id];
}

/** The level's hint in the requested locale — EN fallback, empty for
 *  hint-less ids (sandbox, unknown levels, pack levels without a registered
 *  hint — the UI renders no hint box at all for those). */
export function levelHint(levelId: string, locale: Locale): string {
  const hint = registered[levelId] ?? LEVEL_HINTS[levelId];
  return hint?.[locale] ?? hint?.en ?? '';
}
