// § 9 extension seams — the core knows only registries, never concrete blocks
// or metrics. Registration contracts per engine § 9; nondeterministic extension
// code is rejected at load time by the static scan.

import type { LogEvent } from './events.js';
import type { Rng } from './rng.js';
import type { Task } from './task.js';

/** Internal runtime event routed by the scheduler (distinct from log events). */
export interface RunEvent {
  kind: string;
  taskId?: string;
  /** payload — primitive-defined */
  data?: Record<string, unknown>;
}

export interface ScheduleFn {
  (time: number, event: RunEvent): void;
}

export interface EmitFn {
  (event: Omit<LogEvent, 'seq'>): void;
}

/** § 9: `onEvent(state, event, ctx)` with `ctx = {schedule, rng, emit}`. */
export interface PrimitiveCtx {
  /** virtual time of the event being handled */
  now: number;
  blockId: string;
  schedule: ScheduleFn;
  rng: Rng;
  emit: EmitFn;
  /** routing and graph services (see run-context.ts) */
  services: CtxServices;
}

export interface CtxServices {
  /** forwards a task from (blockId, port) along the declared edges; `pick` selects one edge for fan-out */
  route(blockId: string, port: string, task: Task, pick?: (edgeCount: number) => number): void;
  /** looks up a resolved block param (literal or `$param`-bound) */
  param(blockId: string, name: string): number | boolean | string;
  blockType(blockId: string): string;
  /** first declared edge target of (blockId, port); '' when unconnected (§ 4 arity) */
  successorOf(blockId: string, port: string): string;
  /** shared record store for database/aggregate write-conflict semantics (§ 4.12) */
  records: RecordStore;
  /** register that this task is waiting on a resource (for the wait-for graph, § 4.6) */
  waitFor(waiterTaskId: string, holderTaskId: string, blockId: string): void;
  unwaitFor(waiterTaskId: string): void;
  /** task parked waiting for a slot in a full buffer (queue-block): task → buffer edge */
  waitForSlot(taskId: string, bufferId: string): void;
  unwaitForSlot(taskId: string): void;
  /** buffer's drain is blocked by a parked task (pool worker held): buffer → task edge */
  drainBlockedBy(bufferId: string, taskId: string): void;
  /** run is aborting (deadlock) — handlers can stop scheduling */
  isAborted(): boolean;
  task(taskId: string): Task | undefined;
  makeTask(kind: Task['kind'], meta?: Record<string, unknown>): Task;
  now(): number;
  /** schedules an internal event on another block (acks, pulls, admitted signals) */
  schedule(time: number, blockId: string | undefined, event: RunEvent): void;
  /** emits a log event and folds it through the metric accumulators */
  emitLog(event: Omit<LogEvent, 'seq'>): LogEvent;
  rng: Rng;
  /** run horizon in µs (until bound or deadline) for ramp patterns (§ 4.1) */
  horizonUs: number;
  /** in-edge source blocks of `blockId` that are bounded buffers (pull protocol) */
  predecessorBuffers(blockId: string): string[];
}

/** Shared record store: versioned records for lost-update modelling (§ 4.12, § 4.15). */
export interface RecordStore {
  version(key: string): number;
  /** conditional commit; returns the winning version; `now` stamps the write for staleness (§ 4.11/§ 5.3) */
  commit(key: string, baseVersion: number, now?: number): { version: number; conflict: boolean };
  lastWriteTime(key: string): number;
}

export interface PrimitiveState {
  /** primitive-local, opaque to the core */
  [key: string]: unknown;
}

export interface RegisteredPrimitive {
  typeId: string;
  ports: readonly string[];
  params: Record<string, { type: string; min?: number; max?: number; values?: readonly string[]; default: number | boolean | string }>;
  onEvent(state: PrimitiveState, event: RunEvent, ctx: PrimitiveCtx): void;
  /** build stage (§ 6.1): seeds the block's initial events (e.g. `source` starts generating at t=0) */
  onStart?(state: PrimitiveState, ctx: PrimitiveCtx): void;
  /** execution units of this block instance (utilization/cost, § 5.2); 0 → not an execution unit */
  executionUnits?(state: PrimitiveState, ctx: PrimitiveCtx): number;
}

export class PrimitiveRegistry {
  private byType = new Map<string, RegisteredPrimitive>();

  /** § 9 registration contract: `register(typeId, {ports, params, onEvent})`.
   *  Nondeterministic extension code is rejected at load (§ 9 static scan). */
  register(typeId: string, primitive: RegisteredPrimitive): this {
    rejectNondeterminism(typeId, [primitive.onEvent, primitive.onStart, primitive.executionUnits]);
    this.byType.set(typeId, primitive);
    return this;
  }

  get(typeId: string): RegisteredPrimitive | undefined {
    return this.byType.get(typeId);
  }

  has(typeId: string): boolean {
    return this.byType.has(typeId);
  }
}

export type AccumulatorState = unknown;

export interface MetricAccumulator {
  metricId: string;
  /** pure fold `(state, event) → state` fed events in event order (DET-2 applies) */
  fold(state: AccumulatorState, event: LogEvent, env: MetricEnv): AccumulatorState;
  /** value of the metric for objective/UI reads */
  value(state: AccumulatorState, env: MetricEnv): number;
  /** value restricted to a trailing window ending at run end (§ 5.3), when the metric supports windows */
  windowValue?(state: AccumulatorState, windowUs: number, env: MetricEnv): number;
}

export interface MetricEnv {
  /** virtual time of run end (window semantics, § 5.3) */
  simTime: number;
  records: RecordStore;
}

export class MetricRegistry {
  private byId = new Map<string, MetricAccumulator>();

  /** § 9: rejected at load if nondeterministic (static scan). */
  register(metricId: string, accumulator: MetricAccumulator): this {
    rejectNondeterminism(metricId, [accumulator.fold, accumulator.value, accumulator.windowValue]);
    this.byId.set(metricId, accumulator);
    return this;
  }

  get(metricId: string): MetricAccumulator | undefined {
    return this.byId.get(metricId);
  }

  ids(): string[] {
    return [...this.byId.keys()];
  }
}

export type ObjectiveValue = number | boolean;

export interface ObjectiveEvaluator {
  kind: 'metric' | 'check';
  /** satisfied + observed value for one objective item (engine § 8.3) */
  evaluate(item: ObjectiveItemView, env: ObjectiveEnv): { satisfied: boolean; value: ObjectiveValue };
}

export interface ObjectiveItemView {
  kind: 'metric' | 'check';
  when?: { param: string; value: number | boolean | string };
  metric?: { metric: string; comparator: string; threshold: number; window?: number };
  rule?: string;
  params?: Record<string, number | boolean | string>;
}

export interface ObjectiveEnv {
  metricValue(metricId: string, windowUs: number | undefined): number;
  graph: {
    blocks: { id: string; type: string; params: Record<string, number | boolean | string> }[];
    edges: { id: string; from: { block: string; port: string }; to: { block: string; port: string } }[];
  };
}

export class ObjectiveEvaluatorRegistry {
  private evaluators = new Map<string, ObjectiveEvaluator>();

  /** § 9: rejected at load if nondeterministic (static scan). */
  register(kind: 'metric' | 'check', evaluator: ObjectiveEvaluator): this {
    rejectNondeterminism(`${kind} evaluator`, [evaluator.evaluate]);
    this.evaluators.set(kind, evaluator);
    return this;
  }

  get(kind: 'metric' | 'check'): ObjectiveEvaluator | undefined {
    return this.evaluators.get(kind);
  }
}

// ---- § 9 static nondeterminism scan ----------------------------------------

/** § 8 preset view for the runtime: base type + pinned param defaults. */
export interface PresetDecl {
  extendsType?: string;
  params: Readonly<Record<string, { default: number | boolean | string }>>;
}

const FORBIDDEN: { token: string; pattern: RegExp }[] = [
  // literal member accesses
  { token: 'Math.random', pattern: /Math\.random/ },
  { token: 'Atomics.wait', pattern: /Atomics\.wait/ },
  // bare identifiers (property reads like `.window` are not globals; `$`-/
  // word-prefixed lookalikes like `prefetch` or `updatedAt` are not matches)
  { token: 'Date', pattern: /(?<![\w.$])Date\b/ },
  { token: 'performance', pattern: /(?<![\w.$])performance\b/ },
  { token: 'fetch', pattern: /(?<![\w.$])fetch\s*\(/ },
  { token: 'window', pattern: /(?<![\w.$])window\b/ },
  { token: 'document', pattern: /(?<![\w.$])document\b/ },
  { token: 'setTimeout', pattern: /(?<![\w.$])setTimeout\b/ },
  { token: 'setInterval', pattern: /(?<![\w.$])setInterval\b/ },
  { token: 'queueMicrotask', pattern: /(?<![\w.$])queueMicrotask\b/ },
  { token: 'SharedArrayBuffer', pattern: /(?<![\w.$])SharedArrayBuffer\b/ },
  { token: 'localStorage', pattern: /(?<![\w.$])localStorage\b/ },
  { token: 'indexedDB', pattern: /(?<![\w.$])indexedDB\b/ },
  { token: 'XMLHttpRequest', pattern: /(?<![\w.$])XMLHttpRequest\b/ },
];

/** Removes comments and string/template literals: only executable identifiers
 *  are scanned — a `setTimeout` mention in a comment or string is not a call. */
function stripLiteralsAndComments(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i]!;
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      i++;
      while (i < n && source[i] !== quote) {
        if (source[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Scans extension function sources for forbidden nondeterministic tokens (§ 9 list). */
export function scanForNondeterminism(functions: readonly (Function | undefined)[]): string[] {
  const violations: string[] = [];
  for (const fn of functions) {
    if (typeof fn !== 'function') continue;
    const source = stripLiteralsAndComments(fn.toString());
    for (const { token, pattern } of FORBIDDEN) {
      if (pattern.test(source)) violations.push(`${fn.name || 'anonymous'}: ${token}`);
    }
  }
  return violations;
}

/** Load-time gate (§ 9): an extension with nondeterministic sources is rejected. */
function rejectNondeterminism(id: string, functions: readonly (Function | undefined)[]): void {
  const violations = scanForNondeterminism(functions);
  if (violations.length > 0) {
    throw new Error(`extension "${id}" rejected at load (nondeterminism scan, engine § 9): ${violations.join(', ')}`);
  }
}
