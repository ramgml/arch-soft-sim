// Workspace — palette (left) + Pixi canvas (center) + right panel with run
// controls, run inspector (mode metrics), inspector, objectives, metrics, hint
// box and sandbox extras. The toolbar hosts the language-profile switcher
// (data-model § 9, mc-20), the mode selector — sandbox only: a level/shared
// snapshot has its mode fixed by metadata.mode (§ 2), so the selector is
// disabled there and the palette never re-filters under a level (its blocks
// come from the track's palettes, § 12), — the event-storming workbench
// (sandbox, ddd/clean: empty-canvas click = domain-event sticker, group select
// = declaration-order bounded-context membership), and the level-toggle
// control (§ Level toggles): named variants, switched BEFORE the run.
import { useEffect } from 'react';
import { CORE_MODES } from '@praxis/schema';
import { useStore, visibleToggles } from '../store';
import { localizedTitle, useT, type Locale } from '../i18n';
import { LEVEL_HINTS } from '../hints';
import { PROFILE_IDS } from '../profiles';
import { Palette } from './Palette';
import { CanvasHost } from './CanvasHost';
import { RunControls } from './RunControls';
import { FaultsPanel } from './FaultsPanel';
import { RunInspector } from './RunInspector';
import { VisualizerPanel } from './VisualizerPanel';
import { Inspector } from './Inspector';
import { ObjectivesPanel } from './ObjectivesPanel';
import { MetricsPanel } from './MetricsPanel';
import { RunLog } from './RunLog';
import { SharePanel } from './SharePanel';
import { SandboxPanel } from './SandboxPanel';

export function Workspace() {
  const t = useT();
  const locale = useStore((s) => s.locale);
  const setLocale = useStore((s) => s.setLocale);
  const route = useStore((s) => s.route);
  const scenario = useStore((s) => s.scenario);
  const profileId = useStore((s) => s.profileId);
  const setProfile = useStore((s) => s.setProfile);
  const openLibrary = useStore((s) => s.openLibrary);
  const setMode = useStore((s) => s.setMode);
  const storm = useStore((s) => s.storm);
  const stormGroup = useStore((s) => s.stormGroup);
  const toggleStorm = useStore((s) => s.toggleStorm);
  const setStormGroup = useStore((s) => s.setStormGroup);
  const activeToggle = useStore((s) => s.activeToggle);
  const setToggle = useStore((s) => s.setToggle);
  const baseScenario = useStore((s) => s.baseScenario);
  const runStatus = useStore((s) => s.runStatus);
  const undoCount = useStore((s) => s.undoStack.length);
  const redoCount = useStore((s) => s.redoStack.length);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const resetLevel = useStore((s) => s.resetLevel);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      const st = useStore.getState();
      // mc-60: Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z (and Ctrl+Y) redoes
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        if (e.shiftKey || e.key.toLowerCase() === 'y') st.redo();
        else st.undo();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') st.deleteSelection();
      if (e.key === 'Escape') {
        st.cancelWire();
        st.select(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!scenario || route.view !== 'workspace') return null;
  const isLevel = route.kind === 'level';
  // variants are named in the base document (§ Level toggles); the working
  // snapshot is materialized without them. The Variant selector is a
  // level-workspace control only — a shared/imported snapshot has no base
  // document (openShared resets baseScenario/activeToggle).
  const toggles = visibleToggles({ route, baseScenario });

  return (
    <div className="workspace">
      <Palette />
      <CanvasHost />
      <aside className="right-panel">
        <div className="toolbar">
          <button data-testid="back" onClick={openLibrary}>
            {t('workspace.back')}
          </button>
          <h1>{localizedTitle(scenario.metadata, locale)}</h1>
          {/* mc-63: HUD chips — level context at a glance (sandbox has none) */}
          {isLevel && scenario.kind === 'Level' && (
            <>
              <span className="hud-chip" title="track">
                {scenario.metadata.track}
              </span>
              <span className="hud-chip diff-chip" title={`difficulty ${scenario.metadata.difficulty}/5`}>
                {'★'.repeat(scenario.metadata.difficulty)}
                <span className="muted">{'★'.repeat(5 - scenario.metadata.difficulty)}</span>
              </span>
            </>
          )}
          <label className="profile-switch">
            <span className="muted">Terms</span>
            <select
              data-testid="profile-switch"
              value={profileId ?? ''}
              onChange={(e) => setProfile(e.target.value === '' ? null : e.target.value)}
              aria-label="Language profile"
            >
              <option value="">ids</option>
              {PROFILE_IDS.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
          {/* UI locale (en/ru) — separate from the Terms profile switcher above */}
          <label className="profile-switch locale-switch">
            <span className="muted">{t('locale.label')}</span>
            <select
              data-testid="locale-switch"
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              aria-label="Language"
            >
              <option value="en">EN</option>
              <option value="ru">RU</option>
            </select>
          </label>
          <select
            data-testid="mode-select"
            value={scenario.metadata.mode}
            onChange={(e) => setMode(e.target.value)}
            disabled={route.kind !== 'sandbox'}
            title={route.kind === 'sandbox' ? 'Simulation mode (saved in the scenario, § 2)' : 'The mode is fixed by the level/snapshot (§ 2 metadata.mode)'}
            aria-label="Mode"
          >
            {CORE_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <button
            data-testid="undo-btn"
            onClick={undo}
            disabled={undoCount === 0}
            title="Undo (Ctrl+Z)"
          >
            ↶
          </button>
          <button
            data-testid="redo-btn"
            onClick={redo}
            disabled={redoCount === 0}
            title="Redo (Ctrl+Shift+Z)"
          >
            ↷
          </button>
          {/* «Reset level» (companion #44): back to the authored snapshot and
              the saved working state is cleared — the explicit confirmation. */}
          {isLevel && (
            <button data-testid="reset-level" onClick={resetLevel} title={t('level.reset.hint')}>
              {t('level.reset')}
            </button>
          )}
          {!isLevel && (scenario.metadata.mode === 'ddd' || scenario.metadata.mode === 'clean') && (
            <>
              <button
                data-testid="storm-toggle"
                className={storm ? 'storm-on' : ''}
                onClick={toggleStorm}
                title="Event storming: click an empty canvas spot to drop a domain-event sticker"
              >
                Storm
              </button>
              {storm && (
                <select
                  data-testid="storm-group"
                  value={stormGroup ?? ''}
                  onChange={(e) => setStormGroup(e.target.value === '' ? null : e.target.value)}
                  aria-label="Storm group"
                >
                  <option value="">no group</option>
                  {scenario.blocks
                    .filter((b) => b.type === 'bounded-context')
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {String(b.params['name'] ?? b.id)}
                      </option>
                    ))}
                </select>
              )}
            </>
          )}
          {isLevel && toggles.length > 0 && (
            <label className="profile-switch">
              <span className="muted">Variant</span>
              <select
                data-testid="toggle-select"
                data-active-toggle={activeToggle ?? 'base'}
                value={activeToggle ?? ''}
                onChange={(e) => setToggle(e.target.value === '' ? null : e.target.value)}
                disabled={runStatus === 'running'}
                aria-label="Level toggle"
              >
                <option value="">{t('toggle.base')}</option>
                {toggles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {localizedTitle(v, locale)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <RunControls />
        <FaultsPanel />
        <RunInspector />
        <VisualizerPanel />
        <Inspector />
        <ObjectivesPanel />
        <MetricsPanel />
        <RunLog />
        <SharePanel />
        {isLevel && (
          <div className="hint" data-testid="level-hint">
            {LEVEL_HINTS[route.levelId] ?? ''}
          </div>
        )}
        {route.kind === 'sandbox' && <SandboxPanel />}
      </aside>
    </div>
  );
}
