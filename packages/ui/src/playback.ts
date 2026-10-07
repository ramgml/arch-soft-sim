// Playback controller — animates one dot per task in flight by lerping between
// block ports along the event log timeline. Driven by the Pixi ticker; the UI
// controls (speed / pause / step) delegate here.
import type { LogEvent } from '@praxis/engine';
import { blockCenter, portPos } from './geometry';
import type { Pt } from './geometry';

interface Waypoint {
  t: number; // µs of virtual time
  x: number;
  y: number;
}

const FRAME_STEP_US = 1000 / 60; // wall ms per 60 fps frame
const MIN_TRANSIT_US = 2000;

// Task 71 — the run outcome is gated on the REPLAY: run:end computes the
// result in <100 ms of wall time, but a win is only counted once the run has
// been WATCHED (the replay traverses the whole log) or the user confirms it
// explicitly. `played`/`done`/`onDone` below are that gate's playback side.

/** Replay speeds the RunControls selector offers; prefs persistence (mc-54)
 *  validates the restored speed against this set. Lives here (not in the
 *  component) so boot restore and the selector share one source of truth. */
export const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

export class PlaybackController {
  /** taskId → waypoint timeline (dynamic membership → Map). */
  private tasks = new Map<string, Waypoint[]>();
  private endT = 0;
  private vt = 0;
  /** A log is loaded → toggle/step are meaningful; before that they are no-ops. */
  private loaded = false;
  /** The replay traversed a real log to its end — the run was WATCHED (task 71).
   *  Monotonic per loaded log: re-watching never un-watches. */
  private played = false;
  /** Replay parked at endT — played out, or a log with nothing to play. */
  private done = false;
  /** Fired once per played-out replay when it reaches the end of the log —
   *  the store releases a computed win here (task 71). */
  onDone: (() => void) | null = null;

  /** The run was WATCHED: the replay traversed the whole log (task 71). */
  get playedOut(): boolean {
    return this.played && this.done;
  }
  /** Explicit user pause — never overwritten by autoplay (log:events). */
  private userPaused = false;
  playing = false;
  speed = 1;

  /** Builds per-task waypoint timelines from a finished run's event log. */
  load(events: readonly LogEvent[], blocks: readonly { id: string; x: number; y: number }[]): void {
    this.tasks.clear();
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const last = new Map<string, { blockId: string; t: number }>();
    let endT = 0;
    for (const ev of events) {
      if (ev.time > endT) endT = ev.time;
      if (!ev.taskId) continue;
      const b = ev.blockId ? byId.get(ev.blockId) : undefined;
      if (!b) {
        // Event without a mappable block (`task-dropped` carries no blockId).
        // Freeze the dot at its current spot until this event's time, so the
        // dot dies with the task instead of sticking on the canvas forever.
        const wps = this.tasks.get(ev.taskId);
        if (wps && wps.length > 0) {
          const tail = wps[wps.length - 1]!;
          if (ev.time > tail.t) wps.push({ t: ev.time, x: tail.x, y: tail.y });
        }
        continue;
      }
      const prev = last.get(ev.taskId);
      last.set(ev.taskId, { blockId: ev.blockId!, t: ev.time });
      if (!prev) {
        const c = blockCenter(b);
        this.tasks.set(ev.taskId, [{ t: ev.time, x: c.x, y: c.y }]);
        continue;
      }
      let wps = this.tasks.get(ev.taskId);
      if (!wps) continue;
      if (prev.blockId === ev.blockId) continue; // stays on the same block
      const prevBlock = byId.get(prev.blockId);
      const gap = Math.max(0, ev.time - prev.t);
      const transit = Math.min(gap, Math.max(gap * 0.6, MIN_TRANSIT_US));
      if (prevBlock) {
        const out = portPos(prevBlock, 'out');
        wps.push({ t: ev.time - transit, x: out.x, y: out.y });
      }
      const inp = portPos(b, 'in');
      wps.push({ t: ev.time, x: inp.x, y: inp.y });
    }
    this.endT = endT;
    this.vt = 0;
    this.loaded = true;
    this.played = false;
    this.done = false;
  }

  reset(): void {
    this.tasks.clear();
    this.vt = 0;
    this.endT = 0;
    this.loaded = false;
    this.userPaused = false;
    this.playing = false;
    this.played = false;
    this.done = false;
  }

  /** `run:end` — the LOG is complete, the REPLAY is not. The timeline survives
   * (the worker posts log:events and run:end in one burst) so the ticker can
   * animate the remaining dots to endT, where they all go out; wiping here used
   * to kill the replay the instant it loaded, leaving Speed/Pause/Step dead.
   * The `vt` jump to endT survives only for the sticky fault highlight
   * (`activeFaultTargets`, e2e faults.spec.ts) and only fires once the replay
   * has factually finished. */
  finish(): void {
    if (this.vt < this.endT) return; // replay in progress — let it run its course
    this.complete();
  }

  /** Replay complete: `vt` parks at endT so every fault in the log stays
   *  highlighted on the canvas. The waypoint timelines are KEPT (dot expiry is
   *  positional — `posAt` drops them at their last waypoint) so Play on a
   *  finished replay can re-watch the run (task 71: the controls stay live in
   *  the `finished` state). `onDone` fires only for a played-out replay — an
   *  empty/zero-length log has nothing to watch and stays "computed". */
  private complete(): void {
    this.vt = this.endT;
    this.playing = false;
    this.userPaused = false;
    if (this.done) return;
    this.done = true;
    if (this.played) this.onDone?.();
  }

  /** Re-watch: a finished replay restarts from the top. `played` stays set —
   *  the run has been watched already; re-watching never un-watches. */
  private restart(): void {
    this.vt = 0;
    this.done = false;
  }

  play(): void {
    this.userPaused = false;
    if (this.done) this.restart();
    this.playing = true;
  }

  pause(): void {
    this.userPaused = true;
    this.playing = false;
  }

  /** Autoplay on a fresh events batch — an explicit user pause wins over it. */
  autoplay(): void {
    if (this.userPaused) return;
    this.playing = true;
  }

  toggle(): void {
    if (!this.loaded) return; // meaningful only with a loaded log (§ 6.1)
    if (this.playing) this.pause();
    else this.play();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  /** Current virtual time in µs — fault highlights and log scrubbing read it. */
  get virtualTime(): number {
    return this.vt;
  }

  /** One paused step advances a 60 fps frame worth of sim time at current speed.
   *  On a finished replay the first step restarts it (like play). */
  step(): void {
    if (!this.loaded) return; // meaningful only with a loaded log (§ 6.1)
    this.pause();
    if (this.done) this.restart();
    this.advance(FRAME_STEP_US * 1000 * this.speed);
  }

  /** Called every ticker frame; deltaMS is wall ms. */
  tick(deltaMs: number): void {
    if (!this.playing) return;
    this.advance(deltaMs * 1000 * this.speed);
  }

  private advance(stepUs: number): void {
    this.vt = Math.min(this.vt + stepUs, this.endT);
    if (this.endT > 0) this.played = true; // a real log is being traversed — watched
    if (this.vt >= this.endT) this.complete(); // end of log — replay is done
  }

  private posAt(wps: Waypoint[], vt: number): Pt | null {
    if (wps.length === 0 || vt < wps[0].t) return null;
    const last = wps[wps.length - 1];
    // expired at its last event — also for a single-waypoint timeline (the
    // unconditional return here used to pin such dots on the canvas forever)
    if (vt >= last.t) return null; // task finished — dot gone
    if (wps.length === 1) return { x: last.x, y: last.y };
    let k = 0;
    while (k + 1 < wps.length && wps[k + 1].t <= vt) k++;
    const a = wps[k];
    const b = wps[k + 1];
    const span = b.t - a.t;
    if (span <= 0) return { x: b.x, y: b.y };
    const f = (vt - a.t) / span;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }

  dots(): Pt[] {
    const out: Pt[] = [];
    for (const wps of this.tasks.values()) {
      const p = this.posAt(wps, this.vt);
      if (p) out.push(p);
    }
    return out;
  }
}

export const playback = new PlaybackController();
