// § 8.2 log event types (closed core list) and the append-only event log.
// The log is the input for playback, Gantt, wait-for graph and metrics.

export const CORE_EVENT_TYPES = [
  'task-created', 'task-enqueued', 'task-dequeued', 'task-started', 'task-completed',
  'task-failed', 'task-dropped', 'task-waiting', 'lock-acquired', 'lock-released',
  'breaker-open', 'breaker-half-open', 'breaker-close', 'cache-hit', 'cache-miss',
  'replica-down', 'partition-start', 'partition-end', 'invariant-violation',
] as const;

export type CoreEventType = (typeof CORE_EVENT_TYPES)[number];

export interface LogEvent {
  seq: number;
  time: number;
  type: CoreEventType | `${string}/${string}`;
  taskId?: string;
  blockId?: string;
  edgeId?: string;
  data?: Record<string, unknown>;
}

export class EventLog {
  private events: LogEvent[] = [];
  private nextSeq = 0;

  /** § 9 `ctx.emit` — appends to the event log in event order (DET-2). */
  emit(event: Omit<LogEvent, 'seq'>): LogEvent {
    const full: LogEvent = { seq: this.nextSeq++, ...event };
    this.events.push(full);
    return full;
  }

  all(): readonly LogEvent[] {
    return this.events;
  }

  /** Byte-identical serialization for determinism tests (DET-1): fixed key order. */
  serialize(): string {
    return this.events
      .map((e) => JSON.stringify([e.seq, e.time, e.type, e.taskId ?? null, e.blockId ?? null, e.edgeId ?? null, e.data ?? null]))
      .join('\n');
  }
}
