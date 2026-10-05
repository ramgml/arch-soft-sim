// § 8.1 task entity — the single entity flowing through the graph.
// Lifecycle is closed; terminal states are mutually exclusive and exactly one.

export type TaskKind = 'request' | 'domain-event' | 'write';
export type TaskState = 'created' | 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'dropped' | 'dead-lettered';
export type TerminalState = 'completed' | 'failed' | 'dropped' | 'dead-lettered';

export interface Task {
  id: string;
  createdAt: number;
  kind: TaskKind;
  meta: Record<string, unknown>;
  state: TaskState;
}

const TERMINAL: readonly TerminalState[] = ['completed', 'failed', 'dropped', 'dead-lettered'];

/** Applies a transition; throws on a lifecycle violation (§ 8.1 closed list). */
export function transition(task: Task, to: 'queued' | 'running' | 'waiting' | TerminalState): void {
  if (TERMINAL.includes(task.state as TerminalState)) {
    throw new Error(`task ${task.id}: transition from terminal state ${task.state}`);
  }
  task.state = to;
}

export function isTerminal(task: Task): boolean {
  return TERMINAL.includes(task.state as TerminalState);
}
