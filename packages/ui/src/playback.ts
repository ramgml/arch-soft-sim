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

export class PlaybackController {
  /** taskId → waypoint timeline (dynamic membership → Map). */
  private tasks = new Map<string, Waypoint[]>();
  private endT = 0;
  private vt = 0;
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
  }

  reset(): void {
    this.tasks.clear();
    this.vt = 0;
    this.playing = false;
  }

  /** Run is over: drop the dots and jump `vt` to the end of the log — the
   * canvas fault highlight (`activeFaultTargets`) stays sticky after the run.
   * (`vt` cannot be merely preserved: `load()` restarts it at 0 on every
   * events batch, so at `end` it is far below the last fault moment.) */
  finish(): void {
    this.tasks.clear();
    this.vt = this.endT;
    this.playing = false;
  }

  play(): void {
    this.playing = true;
  }

  pause(): void {
    this.playing = false;
  }

  toggle(): void {
    this.playing = !this.playing;
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  /** Current virtual time in µs — fault highlights and log scrubbing read it. */
  get virtualTime(): number {
    return this.vt;
  }

  /** One paused step advances a 60 fps frame worth of sim time at current speed. */
  step(): void {
    this.vt = Math.min(this.vt + FRAME_STEP_US * 1000 * this.speed, this.endT);
  }

  /** Called every ticker frame; deltaMS is wall ms. */
  tick(deltaMs: number): void {
    if (!this.playing) return;
    this.vt = Math.min(this.vt + deltaMs * 1000 * this.speed, this.endT);
  }

  private posAt(wps: Waypoint[], vt: number): Pt | null {
    if (wps.length === 0 || vt < wps[0].t) return null;
    const last = wps[wps.length - 1];
    if (wps.length === 1) return { x: last.x, y: last.y };
    if (vt >= last.t) return null; // task finished — dot gone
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
