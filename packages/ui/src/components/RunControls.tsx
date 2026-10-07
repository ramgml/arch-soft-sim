// Run controls — Run button, playback speed/pause/step, run-status badge and
// the level-complete banner. The banner is the win condition — terminal status
// `completed` + all objectives satisfied — the same predicate run:end uses to
// record progress (store.ts `isWin`). The Run button is disabled while a run is
// in flight (run() refuses a second run anyway).
import { useMemo } from 'react';
import { useT } from '../i18n';
import { PLAYBACK_SPEEDS } from '../playback';
import { isWin, useStore } from '../store';

const CONFETTI_COLORS = ['#0891b2', '#7c3aed', '#16a34a', '#f59e0b', '#e11d48', '#0ea5e9'];

/** Victory juice (mc-63): 36 falling pieces; randomness lives only in the
 *  overlay presentation — the simulation itself stays deterministic. */
function Confetti(): React.JSX.Element {
  const pieces = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        key: i,
        left: `${(i * 97) % 100}%`,
        delay: `${((i * 37) % 12) / 10}s`,
        duration: `${2.2 + ((i * 53) % 15) / 10}s`,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      })),
    [],
  );
  return (
    <div className="confetti" aria-hidden="true">
      {pieces.map((p) => (
        <i key={p.key} style={{ left: p.left, animationDelay: p.delay, animationDuration: p.duration, background: p.color }} />
      ))}
    </div>
  );
}

export function RunControls() {
  const t = useT();
  const run = useStore((s) => s.run);
  const runStatus = useStore((s) => s.runStatus);
  const objectives = useStore((s) => s.objectives);
  const playing = useStore((s) => s.playing);
  const speed = useStore((s) => s.speed);
  const setSpeed = useStore((s) => s.setSpeed);
  const togglePlayback = useStore((s) => s.togglePlayback);
  const stepPlayback = useStore((s) => s.stepPlayback);

  const won = isWin(runStatus, objectives);

  return (
    <section className="run-controls">
      <div className="row">
        <button data-testid="run-btn" className="primary" onClick={run} disabled={runStatus === 'running'}>
          {t('run.run')}
        </button>
        <select data-testid="playback-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label={t('run.speed')}>
          {PLAYBACK_SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <button data-testid="playback-toggle" onClick={togglePlayback}>
          {playing ? t('run.pause') : t('run.play')}
        </button>
        <button data-testid="playback-step" onClick={stepPlayback}>
          {t('run.step')}
        </button>
      </div>
      {/* run statuses (idle/completed/deadline/deadlock) are untranslated ids */}
      <div data-testid="run-status" className={`status status-${runStatus ?? 'idle'}`}>
        {runStatus ?? 'idle'}
      </div>
      {won && (
        <>
          <div data-testid="level-complete" className="banner">
            <span className="banner-title">{t('run.levelComplete')}</span>
            <span className="banner-sub">{t('run.allObjectives')}</span>
          </div>
          <Confetti />
        </>
      )}
    </section>
  );
}
