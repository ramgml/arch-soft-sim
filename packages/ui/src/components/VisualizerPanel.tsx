// Visualizer panel — the run panel slot for pack visualizers (engine § 9).
// Each visualizer the active track declares (§ 12 `track.visualizers`) is
// loaded by dynamic import(), mounted into its host on every run and fed the
// run's event log in `seq` order; at run end it receives the summary. Panels
// are pure consumers — nothing here reaches the engine worker.
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { useStore } from '../store';
import { CONTENT } from '../content';
import { activeVisualizerIds, getVisualizer, packIdOfVisualizer, registerVisualizer } from '../visualizers';
import type { VisualizerHandle } from '../visualizers';

export function VisualizerPanel() {
  const t = useT();
  const scenario = useStore((s) => s.scenario);
  const contentVersion = useStore((s) => s.contentVersion);
  const runEpoch = useStore((s) => s.runEpoch);
  const events = useStore((s) => s.events);
  const runStatus = useStore((s) => s.runStatus);
  const metrics = useStore((s) => s.metrics);
  const objectives = useStore((s) => s.objectives);
  const ids = activeVisualizerIds(scenario);
  // bumped when a chunk finishes loading (or fails) — remounts the panel set
  const [loadTick, setLoadTick] = useState(0);
  const [loadErrors, setLoadErrors] = useState<Record<string, string>>({});
  const hosts = useRef(new Map<string, HTMLElement>());
  const handles = useRef(new Map<string, VisualizerHandle>());
  const fed = useRef(0);

  // load the declared chunks by dynamic import() and register them (engine § 9)
  useEffect(() => {
    for (const id of ids) {
      const source = CONTENT.visualizers.get(id);
      if (!source || getVisualizer(id)) continue;
      void registerVisualizer(id, source.text)
        .then(() => setLoadErrors((m) => ({ ...m, [id]: '' })))
        .catch((e: unknown) => setLoadErrors((m) => ({ ...m, [id]: e instanceof Error ? e.message : String(e) })))
        .finally(() => setLoadTick((n) => n + 1));
    }
  }, [contentVersion, ids.join('|')]);

  // one visualizer instance per run: mount at run start, unmount at teardown
  useEffect(() => {
    fed.current = 0;
    const mounted: VisualizerHandle[] = [];
    if (runEpoch > 0 && scenario) {
      for (const id of ids) {
        const host = hosts.current.get(id);
        const mod = getVisualizer(id);
        if (!host || !mod) continue;
        const handle = mod.mount(host, { vizId: id, packId: packIdOfVisualizer(id), scenario }) ?? {};
        handles.current.set(id, handle);
        mounted.push(handle);
      }
    }
    return () => {
      for (const handle of mounted) handle.unmount?.();
      handles.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runEpoch, loadTick, contentVersion, ids.join('|')]);

  // register against the event log: every event, in seq order (engine § 8.3)
  useEffect(() => {
    const fresh = events.slice(fed.current);
    fed.current = events.length;
    for (const handle of handles.current.values()) {
      for (const e of fresh) handle.onEvent?.(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events]);

  // run summary once the run leaves `running`
  useEffect(() => {
    if (!runStatus || runStatus === 'running') return;
    for (const handle of handles.current.values()) {
      handle.onEnd?.({ status: runStatus, metrics, objectives: objectives ?? [] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runStatus]);

  if (ids.length === 0) return null;
  return (
    <section className="metrics visualizers" data-testid="visualizers">
      <h2>{t('visualizers.title')}</h2>
      {ids.map((id) => (
        <div key={id} className="visualizer" data-testid={`visualizer-${id}`}>
          <h3 className="viz-title">
            {getVisualizer(id)?.title ?? id} <span className="muted">({id})</span>
          </h3>
          <div
            className="visualizer-host"
            ref={(el) => {
              if (el) hosts.current.set(id, el);
              else hosts.current.delete(id);
            }}
          />
          {loadErrors[id] ? (
            <p className="viz-error" data-testid={`visualizer-error-${id}`}>
              {t('visualizers.loadError', { error: loadErrors[id] })}
            </p>
          ) : null}
        </div>
      ))}
    </section>
  );
}
