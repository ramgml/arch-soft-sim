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
import { useEffect, useState } from 'react';
import { CORE_MODES } from '@praxis/schema';
import { useStore, visibleToggles } from '../store';
import { localizedTitle, useT, type Locale } from '../i18n';
import { levelHint } from '../hints';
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
  // task 73 #1: a refused variant switch leaves the store untouched — the
  // controlled select is remounted to snap its value back to the store's
  // activeToggle (React does not reset an un-re-rendered controlled input).
  const [toggleEpoch, setToggleEpoch] = useState(0);
  // Task 83 #3: the level hint is a spoiler — it renders behind the explicit
  // reveal action and stays revealed per level for the session; hint-less
  // levels (sandbox, pack levels without a registered hint) get no box at all.
  const [hintShown, setHintShown] = useState<string[]>([]);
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
  const hint = isLevel ? levelHint(route.levelId, locale) : '';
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
            {t('common.back')}
          </button>
          <h1>{localizedTitle(scenario.metadata, locale)}</h1>
          {/* mc-63: HUD chips — level context at a glance (sandbox has none) */}
          {isLevel && scenario.kind === 'Level' && (
            <>
              <span className="hud-chip" title={t('workspace.track')}>
                {scenario.metadata.track}
              </span>
              <span className="hud-chip diff-chip" title={t('library.difficulty', { value: scenario.metadata.difficulty })}>
                {'★'.repeat(scenario.metadata.difficulty)}
                <span className="muted">{'★'.repeat(5 - scenario.metadata.difficulty)}</span>
              </span>
            </>
          )}
          <label className="profile-switch">
            <span className="muted">{t('workspace.terms')}</span>
            <select
              data-testid="profile-switch"
              value={profileId ?? ''}
              onChange={(e) => setProfile(e.target.value === '' ? null : e.target.value)}
              aria-label={t('workspace.languageProfile')}
            >
              <option value="">{t('workspace.ids')}</option>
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
              aria-label={t('locale.aria')}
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
            title={route.kind === 'sandbox' ? t('workspace.modeHintSandbox') : undefined}
            aria-label={t('workspace.mode')}
            aria-describedby={route.kind === 'sandbox' ? undefined : 'mode-fixed-hint'}
          >
            {CORE_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          {/* a11y (task 84): a disabled select never gets hover or focus, so a
              title on it is unreachable — the fixed-mode note is real text */}
          {route.kind !== 'sandbox' && (
            <span id="mode-fixed-hint" className="mode-hint" data-testid="mode-hint">
              {t('workspace.modeHintFixed')}
            </span>
          )}
          <button
            data-testid="undo-btn"
            onClick={undo}
            disabled={undoCount === 0}
            title={t('workspace.undo')}
            aria-label={t('workspace.undo')}
          >
            ↶
          </button>
          <button
            data-testid="redo-btn"
            onClick={redo}
            disabled={redoCount === 0}
            title={t('workspace.redo')}
            aria-label={t('workspace.redo')}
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
                title={t('workspace.stormTitle')}
              >
                {t('workspace.storm')}
              </button>
              {storm && (
                <select
                  data-testid="storm-group"
                  value={stormGroup ?? ''}
                  onChange={(e) => setStormGroup(e.target.value === '' ? null : e.target.value)}
                  aria-label={t('workspace.stormGroup')}
                >
                  <option value="">{t('workspace.noGroup')}</option>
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
              <span className="muted">{t('workspace.variant')}</span>
              <select
                key={toggleEpoch}
                data-testid="toggle-select"
                data-active-toggle={activeToggle ?? 'base'}
                value={activeToggle ?? ''}
                onChange={(e) => {
                  const id = e.target.value === '' ? null : e.target.value;
                  // task 73 #1: a switch that discards document edits asks for
                  // an explicit confirmation first (store gates on it)
                  setToggle(id, () => window.confirm(t('toggle.confirm')));
                  if (useStore.getState().activeToggle !== id) setToggleEpoch((n) => n + 1);
                }}
                disabled={runStatus === 'running'}
                aria-label={t('workspace.levelToggle')}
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
        {isLevel &&
          hint !== '' &&
          (hintShown.includes(route.levelId) ? (
            <div className="hint" data-testid="level-hint">
              {hint}
            </div>
          ) : (
            <button
              data-testid="reveal-hint"
              onClick={() => setHintShown((ids) => (ids.includes(route.levelId) ? ids : [...ids, route.levelId]))}
            >
              {t('hint.reveal')}
            </button>
          ))}
        {route.kind === 'sandbox' && <SandboxPanel />}
      </aside>
    </div>
  );
}
