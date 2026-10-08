// Run controls — Run/Stop buttons, playback speed/pause/step, run-status badge,
// the engine-error note and the level-complete banner. The banner is the win
// condition — terminal status `completed` + all objectives satisfied — the same
// predicate run:end uses to park a computed win (store.ts `isWin`). Task 71:
// the banner and confetti are RELEASED only after the run has been watched (the
// replay plays out) or the result confirmed explicitly — until then the win is
// shown as COMPUTED and `solved:true` is not written. Pause/Play/Step are
// disabled in idle/running (nothing to control) and drive the replay in the
// `finished` state. Stop cancels the run in flight (the engine worker is
// terminated — DoD 3); `runError` is the localized report of a run the engine
// failed mid-flight (DoD 4). Task 79: a scenario edit (blocks, edges, params,
// faults…) marks the attached run results STALE — the banner/metrics/heat must
// never look current over an edited document: a stale note replaces the win
// celebration (the computed/released win flags die with the edit, store.ts
// STALE_RESULTS) and the status/result badges carry data-stale.
import { useMemo } from 'react';
import { useT } from '../i18n';
import { PLAYBACK_SPEEDS } from '../playback';
import { isWin, resultsPresent, useStore } from '../store';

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
  const stopRun = useStore((s) => s.stopRun);
  const runStatus = useStore((s) => s.runStatus);
  const runError = useStore((s) => s.runError);
  const objectives = useStore((s) => s.objectives);
  const playing = useStore((s) => s.playing);
  const speed = useStore((s) => s.speed);
  const events = useStore((s) => s.events);
  const activeRunId = useStore((s) => s.activeRunId);
  const winPending = useStore((s) => s.winPending);
  const winReleased = useStore((s) => s.winReleased);
  const replayDone = useStore((s) => s.replayDone);
  const setSpeed = useStore((s) => s.setSpeed);
  const togglePlayback = useStore((s) => s.togglePlayback);
  const stepPlayback = useStore((s) => s.stepPlayback);
  const releaseWin = useStore((s) => s.releaseWin);
  // Task 79: stale run results (the scenario changed under the run) — only
  // meaningful while results are attached at all
  const stale = useStore((s) => s.resultsStale && resultsPresent(s));

  const won = isWin(runStatus, objectives);
  // DoD 3 (task 71): Pause/Play/Step are visibly disabled when they would be
  // dead no-ops — idle (no log) and running (the log is not delivered yet);
  // in the `finished` state they drive the replay.
  const playbackEnabled = activeRunId === null && runStatus !== 'running' && events.length > 0;
  // DoD 1 (task 71): a Run without a played-out replay marks the result
  // COMPUTED, not played (untranslated id, like the run statuses).
  const finished = runStatus !== null && runStatus !== 'running';

  return (
    <section className="run-controls">
      <div className="row">
        <button data-testid="run-btn" className="primary" onClick={run} disabled={runStatus === 'running'}>
          {t('run.run')}
        </button>
        {/* DoD 3: Stop cancels the run in flight — dead when nothing runs */}
        <button data-testid="stop-btn" onClick={stopRun} disabled={runStatus !== 'running'}>
          {t('run.stop')}
        </button>
        <select data-testid="playback-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label={t('run.speed')}>
          {PLAYBACK_SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <button data-testid="playback-toggle" onClick={togglePlayback} disabled={!playbackEnabled}>
          {playing ? t('run.pause') : t('run.play')}
        </button>
        <button data-testid="playback-step" onClick={stepPlayback} disabled={!playbackEnabled}>
          {t('run.step')}
        </button>
      </div>
      {/* run statuses (idle/completed/deadline/deadlock) are untranslated ids */}
      <div data-testid="run-status" className={`status status-${runStatus ?? 'idle'}`} data-stale={String(stale)}>
        {runStatus ?? 'idle'}
      </div>
      {/* DoD 4: the engine/worker failed mid-run — localized report (Message),
          the raw engine text rides in as the {error} parameter */}
      {runError && (
        <div data-testid="run-error" className="banner banner-error">
          {t(runError.key, runError.params)}
        </div>
      )}
      {finished && (
        <div data-testid="result-kind" className={`status status-${replayDone ? 'played' : 'computed'}`} data-stale={String(stale)}>
          {replayDone ? 'played' : 'computed'}
        </div>
      )}
      {/* Task 79 DoD 1/3: the explicit stale marking — the results above
          (status/metrics/objectives/heat) belong to a PRE-edit scenario. The
          win banners below never render over it: the edit dropped the
          computed/released win flags and the parked pending win. */}
      {stale && (
        <div data-testid="results-stale" className="banner banner-stale">
          <span className="banner-title">{t('run.resultsStale')}</span>
          <span className="banner-sub">{t('run.resultsStaleSub')}</span>
        </div>
      )}
      {won && winPending && !stale && (
        <div data-testid="win-computed" className="banner banner-pending">
          <span className="banner-title">{t('run.winComputed')}</span>
          <span className="banner-sub">{t('run.winComputedSub')}</span>
          <button data-testid="confirm-result" onClick={releaseWin}>
            {t('run.confirm')}
          </button>
        </div>
      )}
      {won && winReleased && !stale && (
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
