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

  it('a single-waypoint dot expires by vt instead of sticking', () => {
    const p = new PlaybackController();
    // one waypoint only — e.g. a task created and dropped at the same instant
    p.load([ev(0, 5, 'task-created', 't1', 'src')], blocks);
    p.play();
    p.tick(0.003); // vt = 3 µs — before its only waypoint: not born yet
    expect(p.dots()).toHaveLength(0);
    p.tick(0.002); // vt = 5 µs — at its last waypoint: expired already
    expect(p.dots()).toHaveLength(0);
    p.tick(0.002); // vt = 7 µs — past it: still nothing (was stuck forever)
    expect(p.dots()).toHaveLength(0);
  });
});

describe('playback lifecycle', () => {
  const log = [
    ev(0, 0, 'task-created', 't1', 'src'),
    ev(1, 10_000, 'task-enqueued', 't1', 'queue'),
    ev(2, 20_000, 'task-dequeued', 't1', 'queue'),
  ];

  it('run:end mid-replay keeps the timeline — the dots animate on to endT', () => {
    const p = new PlaybackController();
    p.load(log, blocks);
    p.autoplay();
    p.tick(5); // vt = 5 ms — mid-replay (the worker bursts events + end)
    p.finish(); // run:end must NOT wipe the timeline
    expect(p.virtualTime).toBe(5_000);
    expect(p.dots().length).toBeGreaterThan(0);
    p.tick(20); // the ticker runs the replay out to the end of the log
    expect(p.dots()).toHaveLength(0);
    expect(p.playing).toBe(false);
  });

  it('vt parks at endT (sticky fault highlight) only when the replay finishes', () => {
    const p = new PlaybackController();
    p.load(log, blocks);
    p.autoplay();
    p.tick(5);
    p.finish(); // run:end — replay not finished: no vt jump
    expect(p.virtualTime).toBe(5_000);
    p.tick(20); // …completion parks it at the end of the log
    expect(p.virtualTime).toBe(20_000);
  });

  it('reset() zeroes endT — Step during the next run cannot flash old faults', () => {
    const p = new PlaybackController();
    p.load(log, blocks); // endT = 20 ms of virtual time
    p.reset();
    p.step(); // no log loaded — no-op
    expect(p.virtualTime).toBe(0);
    // a stale endT would let vt advance into the previous log's range
    p.play();
    p.tick(16);
    expect(p.virtualTime).toBe(0);
  });

  it('toggle and step before a log is loaded are safe no-ops', () => {
    const p = new PlaybackController();
    p.toggle();
    expect(p.playing).toBe(false);
    p.toggle();
    expect(p.playing).toBe(false);
    p.step();
    expect(p.virtualTime).toBe(0);
    expect(p.dots()).toEqual([]);
  });

  it('an explicit user pause is not overwritten by autoplay', () => {
    const p = new PlaybackController();
    p.load(log, blocks);
    p.autoplay();
    expect(p.playing).toBe(true);
    p.pause(); // the user stops the replay explicitly
    p.load(log, blocks); // the next events batch autoplays — except it must not
    p.autoplay();
    expect(p.playing).toBe(false);
    // …while a plain play() (a fresh manual start) resumes normally
    p.play();
    expect(p.playing).toBe(true);
  });
});

describe('watched tracking (task 71)', () => {
  const log = [
    ev(0, 0, 'task-created', 't1', 'src'),
    ev(1, 10_000, 'task-enqueued', 't1', 'queue'),
    ev(2, 20_000, 'task-dequeued', 't1', 'queue'),
  ];

  it('a played-out replay reports watched and fires onDone once', () => {
    const p = new PlaybackController();
    let dones = 0;
    p.onDone = () => dones++;
    p.load(log, blocks);
    expect(p.playedOut).toBe(false);
    p.autoplay();
    p.tick(5); // mid-replay
    p.finish(); // run:end arrives early — not watched yet, no release
    expect(p.playedOut).toBe(false);
    expect(dones).toBe(0);
    p.tick(20); // the ticker plays the log out to its end — now it is watched
    expect(p.playedOut).toBe(true);
    expect(dones).toBe(1);
  });

  it('a log with nothing to play never reports watched (confirmation required)', () => {
    const p = new PlaybackController();
    let dones = 0;
    p.onDone = () => dones++;
    p.load([], blocks);
    p.finish(); // empty log — vt trivially sits at the end, nothing was watched
    expect(p.playedOut).toBe(false);
    expect(dones).toBe(0);
    p.step(); // still nothing to traverse
    expect(p.playedOut).toBe(false);
  });

  it('Play/Step on a finished replay re-watch it from the top', () => {
    const p = new PlaybackController();
    p.load(log, blocks);
    p.play();
    p.tick(30); // played out — done and watched
    expect(p.playedOut).toBe(true);
    p.play(); // restart: the controls stay live in the `finished` state
    expect(p.virtualTime).toBe(0);
    expect(p.playing).toBe(true);
    p.tick(5);
    expect(p.virtualTime).toBe(5_000);
    expect(p.dots().length).toBeGreaterThan(0); // the timeline survives completion
    p.pause();
    p.tick(30); // paused — stays put
    expect(p.virtualTime).toBe(5_000);
    p.step(); // one frame forward, staying paused
    expect(p.virtualTime).toBeGreaterThan(5_000);
    expect(p.playing).toBe(false);
  });
});
