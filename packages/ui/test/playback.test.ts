// Regression: a task dropped by a queue produces `task-dropped` without
// blockId (engine queues.ts), so its waypoint timeline stops at the first
// event. posAt used to return such single-waypoint dots unconditionally —
// hundreds of dropped tasks left stuck dots on the canvas after a run.
import { describe, expect, it } from 'vitest';
import type { LogEvent } from '@praxis/engine';
import { PlaybackController } from '../src/playback.js';

const blocks = [
  { id: 'src', x: 0, y: 0 },
  { id: 'queue', x: 200, y: 0 },
];

const ev = (seq: number, time: number, type: string, taskId?: string, blockId?: string): LogEvent => ({
  seq,
  time,
  type: type as LogEvent['type'],
  taskId,
  blockId,
});

describe('playback dots for dropped tasks', () => {
  it('a single-event task (dropped) shows while alive and expires at its last event', () => {
    const p = new PlaybackController();
    // created at src at t=0, dropped at t=10 (task-dropped carries no blockId)
    p.load([ev(0, 0, 'task-created', 't1', 'src'), ev(1, 10, 'task-dropped', 't1')], blocks);
    p.play();
    p.tick(0.005); // vt = 5 µs — task still alive
    expect(p.dots()).toHaveLength(1);
    p.tick(0.01); // vt = 15 µs — past the drop: no dot may remain
    expect(p.dots()).toHaveLength(0);
  });

  it('dots of completed multi-waypoint tasks are gone at end of log', () => {
    const p = new PlaybackController();
    p.load(
      [
        ev(0, 0, 'task-created', 't1', 'src'),
        ev(1, 10, 'task-enqueued', 't1', 'queue'),
        ev(2, 20, 'task-dequeued', 't1', 'queue'),
      ],
      blocks,
    );
    p.play();
    p.tick(0.025);
    expect(p.dots()).toHaveLength(0);
    expect(p.virtualTime).toBe(20);
  });
});
