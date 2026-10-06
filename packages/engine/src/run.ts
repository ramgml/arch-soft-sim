// Run lifecycle § 6.1 — build → validate → run → event log + metrics →
// objectives — and the § 8.3 run protocol payloads. The engine is a pure TS
// module: no DOM, no wall clock (VT-2); wall-clock throttling of metrics
// batches is transport-only and lives in the Worker entry, not here.
// All mutable run state lives inside runScenario's closure: runs are isolated
// and deterministic (DET-1).

import { PortId, Scenario, blockDecl, finding, type Finding } from '@praxis/schema';
import { EventLog, LogEvent } from './events.js';
import { MinHeap } from './heap.js';
import { createMetricsState, MetricsState } from './metrics.js';
import {
  MetricRegistry,
  ObjectiveCheckDetail,
  ObjectiveEvaluatorRegistry,
  ObjectiveItemView,
  PrimitiveCtx,
  PrimitiveRegistry,
  PrimitiveState,
  PresetDecl,
  RecordStore,
  RunEvent,
  CtxServices,
} from './registries.js';
import { createRng, Rng } from './rng.js';
import { Task, isTerminal, transition } from './task.js';

export interface RunConfig {
  runId: string;
  scenario: Scenario;
  /** parameter overrides for the Inspector (§ 5); defaults come from the scenario */
  params: Record<string, number | boolean | string>;
  seed: number;
  /** integer µs bound or "completion" (§ 6.1 defaults: "completion" + 3 600 000 000 µs) */
  until: number | 'completion';
  deadline?: number;
  /** § 8 presets loaded from content: block type → decl (extendsType + pinned params) */
  presets?: ReadonlyMap<string, PresetDecl>;
}

export type RunStatus = 'completed' | 'deadline' | 'deadlock' | 'invalid';

export interface DeadlockDiagnostics {
  waitForEdges: { waiter: string; holder: string; blockId: string }[];
  participants: string[];
}

export interface ObjectiveResult {
  kind: 'metric' | 'check';
  satisfied: boolean;
  value: number | boolean;
  /** § 8.3 details: the violating edges of a check item (`{edgeId, from, to}`,
   *  from/to = block ids); core check rules always report the list */
  details?: ObjectiveCheckDetail[];
}

export interface RunResult {
  runId: string;
  status: RunStatus;
  log: EventLog;
  metrics: Record<string, number>;
  objectives: ObjectiveResult[];
  diagnostics?: { violations?: unknown[]; deadlock?: DeadlockDiagnostics; reachedBound?: number };
}

interface SchedEvent extends RunEvent {
  time: number;
  seq: number;
  blockId?: string;
}

const DEFAULT_DEADLINE_US = 3_600_000_000;

/** § 7 run gate: the violations that make the scenario unrunnable as-is.
 *  Deliberately NOT the schema validator's authoring rule set (§ 6) — see the
 *  comment at the call site. */
function runGateViolations(scenario: Scenario, primitives: PrimitiveRegistry): Finding[] {
  const out: Finding[] = [];
  const blockIds = new Set<string>();
  const typeOf = new Map<string, string>();
  for (const [i, b] of scenario.blocks.entries()) {
    if (blockIds.has(b.id)) out.push(finding(`blocks[${i}]`, 'id-uniqueness', `duplicate block id "${b.id}"`));
    blockIds.add(b.id);
    typeOf.set(b.id, b.type);
  }
  const paramIds = new Set(scenario.parameters.map((p) => p.id));
  const edgeIds = new Set<string>();
  for (const [i, e] of scenario.edges.entries()) {
    if (edgeIds.has(e.id)) out.push(finding(`edges[${i}]`, 'id-uniqueness', `duplicate edge id "${e.id}"`));
    edgeIds.add(e.id);
    if (!blockIds.has(e.from.block)) {
      out.push(finding(`edges[${i}].from.block`, 'edge-endpoints', `edge references unknown block "${e.from.block}"`));
    } else {
      const decl = primitives.get(typeOf.get(e.from.block)!);
      if (decl && !decl.ports.includes(e.from.port as PortId)) {
        out.push(finding(`edges[${i}].from.port`, 'edge-endpoints', `block "${e.from.block}" (${decl.typeId}) has no port "${e.from.port}"`));
      }
    }
    if (!blockIds.has(e.to.block)) {
      out.push(finding(`edges[${i}].to.block`, 'edge-endpoints', `edge references unknown block "${e.to.block}"`));
    } else {
      if (e.to.port !== 'in') {
        out.push(finding(`edges[${i}].to.port`, 'edge-endpoints', `edge target port must be "in" (§ 4), got "${e.to.port}"`));
      }
      const decl = primitives.get(typeOf.get(e.to.block)!);
      if (decl && !decl.ports.includes('in')) {
        out.push(finding(`edges[${i}].to.port`, 'edge-endpoints', `block "${e.to.block}" (${decl.typeId}) has no port "in"`));
      }
    }
  }
  for (const [i, f] of scenario.faults.entries()) {
    if (!blockIds.has(f.target)) out.push(finding(`faults[${i}].target`, 'fault-target', `fault targets unknown block "${f.target}"`));
  }
  for (const [i, b] of scenario.blocks.entries()) {
    for (const value of Object.values(b.params)) {
      if (typeof value === 'string' && value.startsWith('$') && !paramIds.has(value.slice(1))) {
        out.push(finding(`blocks[${i}].params`, 'param-binding', `binding "${value}" references undeclared parameter "${value.slice(1)}"`));
      }
    }
  }
  return out;
}

export interface RunOptions {
  /** transport-only observer (§ 8.3 throttled metrics:batch); never affects results */
  onProgress?: (simTime: number, metrics: Record<string, number>) => void;
}

export function runScenario(
  config: RunConfig,
  primitives: PrimitiveRegistry,
  metricRegistry: MetricRegistry,
  evaluatorRegistry: ObjectiveEvaluatorRegistry,
  options: RunOptions = {},
): RunResult {
  const { scenario } = config;
  const log = new EventLog();
  const metricState = createMetricsState();
  const runRng = createRng(config.seed);

  // ---- build (§ 6.1): blocks, resolved params, edge routing, faults
  const paramValues = new Map<string, number | boolean | string>();
  for (const p of scenario.parameters) paramValues.set(p.id, config.params[p.id] ?? p.default);

  const boundParams = new Map<string, Record<string, number | boolean | string>>();
  for (const b of scenario.blocks) {
    const resolved: Record<string, number | boolean | string> = {};
    // § 3 catalog defaults first: an omitted param uses the catalog value at runtime
    const runtimeType = config.presets?.get(b.type)?.extendsType ?? b.type;
    const catalog = blockDecl(runtimeType);
    if (catalog) {
      for (const [name, decl] of Object.entries(catalog.params)) resolved[name] = decl.default;
    }
    for (const [name, value] of Object.entries(b.params)) {
      resolved[name] = typeof value === 'string' && value.startsWith('$') ? (paramValues.get(value.slice(1)) ?? value) : value;
    }
    // § 8 preset: pinned param values act as defaults; scenario params override
    const preset = config.presets?.get(b.type);
    if (preset) {
      for (const [name, decl] of Object.entries(preset.params)) {
        if (resolved[name] === undefined) resolved[name] = decl.default;
      }
    }
    boundParams.set(b.id, resolved);
  }

  const blocks = new Map<string, { type: string; state: Record<string, unknown> }>();
  for (const b of scenario.blocks) {
    blocks.set(b.id, { type: config.presets?.get(b.type)?.extendsType ?? b.type, state: {} });
  }

  // § 7: an invalid scenario is rejected before the scheduler starts, with the
  // full violation list (status invalid) — nothing is scheduled, the log stays
  // empty. The run gate checks the invariants the scheduler itself depends on:
  // id uniqueness, edge endpoints against the REGISTERED primitives (§ 9 — the
  // registry is the engine's truth for ports), fault targets, $param bindings.
  // Authoring discipline (palette/mode, catalog param ranges, objective and
  // deadline completeness) belongs to the schema validator and has run-level
  // defaults here.
  const violations = runGateViolations(scenario, primitives);

  // execution-unit capacity for utilization/cost (§ 5.2)
  for (const b of scenario.blocks) {
    if (b.type === 'worker-pool') metricState.units.set(b.id, Number(boundParams.get(b.id)?.workers ?? 4));
    if (b.type === 'event-loop') metricState.units.set(b.id, 1);
  }

  const records = createRecordStore();
  let aborted = false;
  let pendingDeadlock: DeadlockDiagnostics | undefined;

  // ---- scheduler (§ 2): one min-heap keyed (time, seq); SCH-2 seq at schedule time
  const heap = new MinHeap<SchedEvent>();
  let nextSeq = 0;
  let now = 0;
  let nextTaskId = 0;
  const tasks = new Map<string, Task>();

  const schedule = (time: number, blockId: string | undefined, event: RunEvent): void => {
    if (time < now) throw new Error(`SCH-5 violation: schedule(${time}) < now(${now}) at ${blockId ?? '?'}`);
    heap.push({ ...event, blockId, time, seq: nextSeq++ });
  };

  // ---- metrics are event-driven accumulators (§ 5.1): every emitted log event
  // is folded through all registered accumulators immediately
  const emitLog = (event: Omit<LogEvent, 'seq'>): LogEvent => {
    const full = log.emit(event);
    for (const id of metricRegistry.ids()) {
      const acc = metricRegistry.get(id)!;
      acc.fold(metricState, full, { simTime: 0, records });
    }
    // § 7.4: at `partition-end` a `waiting` task whose wake-up counterpart
    // (wait-for holder) has gone terminal wakes with a failure; without a
    // partition-end it waits until the run ends (status deadline), still
    // visible in the wait-for graph (the waitFor entry persists).
    if (full.type === 'partition-end') wakeStrandedWaiters();
    return full;
  };

  // ---- task lifecycle helpers (§ 8.1)
  function makeTask(kind: Task['kind'], meta: Record<string, unknown> = {}): Task {
    const task: Task = { id: `task-${nextTaskId++}`, createdAt: now, kind, meta, state: 'created' };
    tasks.set(task.id, task);
    return task;
  }

  function terminalFail(task: Task, blockId: string, data: Record<string, unknown>): void {
    if (!isTerminal(task)) transition(task, 'failed');
    emitLog({ time: now, type: 'task-failed', taskId: task.id, blockId, data: { taskKind: task.kind, ...data } });
  }

  const slotWaits = new Map<string, string>(); // taskId → bufferId (task → block edge)
  const drainBlocks = new Map<string, Set<string>>(); // bufferId → parked taskIds (block → task edges)
  const waitFor = new Map<string, { holder: string; blockId: string }>();

  function findCycleFrom(start: string): string[] | undefined {
    // each registration adds exactly one edge; a new cycle must contain it, so
    // the walk starts at the new edge's target — no persistent cache (a cached
    // "cycle-free" verdict is invalidated by every added edge)
    const visited = new Set<string>();
    const path: string[] = [];
    const visit = (node: string): string[] | undefined => {
      if (visited.has(node)) return undefined;
      const idx = path.indexOf(node);
      if (idx >= 0) return path.slice(idx);
      path.push(node);
      const nexts: string[] =
        node.startsWith('b:')
          ? [...(drainBlocks.get(node.slice(2)) ?? [])].map((t) => `t:${t}`)
          : [
              ...(waitFor.has(node.slice(2)) ? [`t:${waitFor.get(node.slice(2))!.holder}`] : []),
              ...(slotWaits.has(node.slice(2)) ? [`b:${slotWaits.get(node.slice(2))!}`] : []),
            ];
      for (const n of nexts) {
        const cycle = visit(n);
        if (cycle) return cycle;
      }
      path.pop();
      visited.add(node);
      return undefined;
    };
    return visit(start);
  }

  function checkDeadlockFrom(node: string): void {
    // § 4.6: check whether the newly added wait closes a cycle
    const cycle = findCycleFrom(node);
    if (cycle && cycle.length > 0) {
      pendingDeadlock = {
        waitForEdges: [...waitFor.entries()].map(([waiter, w]) => ({ waiter, holder: w.holder, blockId: w.blockId })),
        participants: cycle.map((n) => n.slice(2)),
      };
      aborted = true;
    }
  }

  /** § 7.4: wake waiters whose holder went terminal without releasing them —
   *  the wake-up counterpart disappeared (e.g. isolated by a partition). */
  function wakeStrandedWaiters(): void {
    for (const [waiterId, w] of [...waitFor]) {
      const holder = tasks.get(w.holder);
      if (!holder || !isTerminal(holder)) continue;
      const waiter = tasks.get(waiterId);
      waitFor.delete(waiterId);
      if (!waiter || isTerminal(waiter) || waiter.state !== 'waiting') continue;
      terminalFail(waiter, w.blockId, { reason: 'counterpart-isolated' });
    }
  }

  const deadlineUs = config.until === 'completion' ? (config.deadline ?? DEFAULT_DEADLINE_US) : config.until;

  const services: CtxServices = {
    route(blockId, port, task, pick) {
      const list = scenario.edges
        .filter((e) => e.from.block === blockId && e.from.port === port)
        .map((e) => ({ edgeId: e.id, to: e.to.block, delay: e.delay }));
      // § 5.2 dlq_count counts dead-lettered tasks whether or not the dlq port
      // is wired on: the dead-letter record is emitted at the transition point.
      const deadLetter = (): void => {
        if (!isTerminal(task)) transition(task, 'dead-lettered');
        emitLog({ time: now, type: 'task-failed', taskId: task.id, blockId, data: { taskKind: task.kind, reason: 'dead-letter' } });
      };
      if (list.length === 0) {
        // § 4: unconnected fail/miss/dlq → terminal failed; dlq provenance in data
        if (port === 'dlq' || port === 'fail' || port === 'miss') {
          if (port === 'dlq') deadLetter();
          else terminalFail(task, blockId, { reason: `unconnected-${port}` });
        }
        return;
      }
      if (port === 'dlq') deadLetter();
      const chosen = list[pick ? Math.max(0, Math.min(list.length - 1, pick(list.length))) : 0]!;
      schedule(now + chosen.delay, chosen.to, { kind: 'deliver', taskId: task.id, data: { viaEdge: chosen.edgeId, viaPort: port, fromBlock: blockId } });
    },
    param: (blockId, name) => {
      const v = boundParams.get(blockId)?.[name];
      if (v === undefined) throw new Error(`param ${blockId}.${name} is not resolvable`);
      return v;
    },
    blockType: (blockId) => blocks.get(blockId)?.type ?? '',
    successorOf: (blockId, port) => scenario.edges.find((e) => e.from.block === blockId && e.from.port === port)?.to.block ?? '',
    outTargets: (blockId, port) => scenario.edges.filter((e) => e.from.block === blockId && e.from.port === port).map((e) => e.to.block),
    inEdgeIndex: (blockId, edgeId) => {
      const inEdges = scenario.edges.filter((e) => e.to.block === blockId);
      return inEdges.findIndex((e) => e.id === edgeId);
    },
    records,
    waitFor: (waiterTaskId, holderTaskId, blockId) => {
      waitFor.set(waiterTaskId, { holder: holderTaskId, blockId });
      checkDeadlockFrom(`t:${holderTaskId}`);
    },
    unwaitFor: (waiterTaskId) => {
      waitFor.delete(waiterTaskId);
    },
    waitForSlot: (taskId, bufferId) => {
      slotWaits.set(taskId, bufferId);
      checkDeadlockFrom(`b:${bufferId}`);
    },
    unwaitForSlot: (taskId) => {
      slotWaits.delete(taskId);
    },
    drainBlockedBy: (bufferId, taskId) => {
      const set = drainBlocks.get(bufferId) ?? new Set<string>();
      set.add(taskId);
      drainBlocks.set(bufferId, set);
      checkDeadlockFrom(`t:${taskId}`);
    },
    cancelWaits: (taskId) => {
      waitFor.delete(taskId);
      slotWaits.delete(taskId);
    },
    isAborted: () => aborted,
    task: (taskId) => tasks.get(taskId),
    makeTask,
    now: () => now,
    schedule: (time, blockId, event) => schedule(time, blockId, event),
    emitLog,
    rng: runRng,
    horizonUs: deadlineUs,
    predecessorBuffers: (blockId) =>
      scenario.edges
        .filter((e) => e.to.block === blockId)
        .map((e) => e.from.block)
        .filter((from) => {
          const t = blocks.get(from)?.type;
          return t === 'queue' || t === 'channel';
        }),
  };

  const ctxFor = (blockId: string): PrimitiveCtx => ({
    now,
    blockId,
    schedule: (time, event) => schedule(time, blockId, event),
    rng: runRng,
    emit: (event) => emitLog({ ...event, blockId: event.blockId ?? blockId }),
    services,
  });

  // seed initial events: sources start generating at t=0 (declaration order, DET-3)
  if (violations.length === 0) {
    for (const b of scenario.blocks) {
      // § 8: a preset block runs as its base type — a preset over `source`
      // generates too (same resolution as the block table above)
      if ((config.presets?.get(b.type)?.extendsType ?? b.type) === 'source') schedule(0, b.id, { kind: 'generate' });
    }
    // faults fire as ordinary scheduled events (§ 6.2)
    for (const f of scenario.faults) {
      schedule(f.at, f.target, { kind: 'fault', data: { action: f.action, params: f.params } });
    }
  }

  // ---- run loop (SCH-4): pop minimal event, advance virtual time, execute handler
  let status: RunStatus = violations.length > 0 ? 'invalid' : 'completed';
  let sinceProgress = 0;
  const computeMetrics = (at: number): Record<string, number> => {
    const values: Record<string, number> = {};
    for (const id of metricRegistry.ids()) {
      values[id] = metricRegistry.get(id)!.value(metricState, { simTime: at, records });
    }
    return values;
  };
  while (violations.length === 0) {
    if (aborted) {
      status = 'deadlock';
      break;
    }
    const event = heap.pop();
    if (!event) {
      // § 6: an empty heap ends the run — no tasks in flight is `completed`
      // regardless of the until mode; `deadline` requires the bound to be reached
      status = 'completed';
      break;
    }
    if (event.time >= deadlineUs) {
      status = 'deadline';
      break;
    }
    now = event.time; // virtual time never decreases
    const targetBlockId = event.blockId;
    if (!targetBlockId) continue;
    const target = blocks.get(targetBlockId);
    if (!target) continue;
    const primitive = primitives.get(target.type);
    if (!primitive) continue;
    primitive.onEvent(target.state as PrimitiveState, event as RunEvent, ctxFor(targetBlockId));
    // transport observer: coarse, deterministic-triggered; the worker throttles by wall time
    if (options.onProgress && ++sinceProgress >= 65536) {
      sinceProgress = 0;
      options.onProgress(now, computeMetrics(now));
    }
  }

  // ---- final authoritative metrics (§ 8.3: the final batch precedes run:end)
  const simTime = now;
  const metricValues: Record<string, number> = computeMetrics(simTime);

  // ---- objectives (§ 8.3 run:end.objectives)
  const objectives: ObjectiveResult[] = [];
  const objectiveEnv = {
    metricValue: (metricId: string, windowUs?: number): number => {
      const acc = metricRegistry.get(metricId);
      if (!acc) return Number.NaN;
      return windowUs !== undefined && acc.windowValue ? acc.windowValue(metricState, windowUs, { simTime, records }) : acc.value(metricState, { simTime, records });
    },
    graph: {
      blocks: scenario.blocks.map((b) => ({ id: b.id, type: b.type, params: boundParams.get(b.id) ?? {} })),
      edges: scenario.edges.map((e) => ({ id: e.id, from: { block: e.from.block, port: e.from.port }, to: { block: e.to.block, port: e.to.port } })),
    },
  };
  for (const item of scenario.objective) {
    const evaluator = evaluatorRegistry.get(item.kind);
    const view = item as ObjectiveItemView;
    if (view.when) {
      const pv = paramValues.get(view.when.param);
      if (pv !== view.when.value) {
        objectives.push({ kind: view.kind, satisfied: true, value: 1 }); // condition inactive → holds
        continue;
      }
    }
    if (!evaluator) {
      objectives.push({ kind: view.kind, satisfied: false, value: 0 });
      continue;
    }
    const res = evaluator.evaluate(view, objectiveEnv);
    objectives.push({
      kind: view.kind,
      satisfied: res.satisfied,
      value: res.value,
      ...(res.details ? { details: res.details } : {}),
    });
  }

  return {
    runId: config.runId,
    status,
    log,
    metrics: metricValues,
    objectives,
    diagnostics:
      status === 'deadlock' ? { deadlock: pendingDeadlock ?? undefined }
        : status === 'deadline' ? { reachedBound: deadlineUs }
          : status === 'invalid' ? { violations }
            : undefined,
  };
}

export function createRecordStore(): RecordStore {
  const versions = new Map<string, { version: number; lastWrite: number }>();
  return {
    version: (key) => versions.get(key)?.version ?? 0,
    commit: (key, baseVersion, now = 0) => {
      const current = versions.get(key);
      const conflict = current !== undefined && current.version !== baseVersion;
      const version = (current?.version ?? 0) + 1;
      versions.set(key, { version, lastWrite: now });
      return { version, conflict };
    },
    lastWriteTime: (key) => versions.get(key)?.lastWrite ?? 0,
  };
}
