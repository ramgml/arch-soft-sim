// Run controls — Run button, playback speed/pause/step, run-status badge and
// the level-complete banner (all objectives satisfied).
import { useStore } from '../store';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

export function RunControls() {
  const run = useStore((s) => s.run);
  const runStatus = useStore((s) => s.runStatus);
  const objectives = useStore((s) => s.objectives);
  const playing = useStore((s) => s.playing);
  const speed = useStore((s) => s.speed);
  const setSpeed = useStore((s) => s.setSpeed);
  const togglePlayback = useStore((s) => s.togglePlayback);
  const stepPlayback = useStore((s) => s.stepPlayback);

  const allSatisfied = (objectives?.length ?? 0) > 0 && objectives!.every((o) => o.satisfied);

  return (
    <section className="run-controls">
      <div className="row">
        <button data-testid="run-btn" className="primary" onClick={run}>
          Run
        </button>
        <select data-testid="playback-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <button data-testid="playback-toggle" onClick={togglePlayback}>
          {playing ? '⏸ Pause' : '▶ Play'}
        </button>
        <button data-testid="playback-step" onClick={stepPlayback}>
          ⏭ Step
        </button>
      </div>
      <div data-testid="run-status" className={`status status-${runStatus ?? 'idle'}`}>
        {runStatus ?? 'idle'}
      </div>
      {allSatisfied && (
        <div data-testid="level-complete" className="banner">
          Level complete
        </div>
      )}
    </section>
  );
}
