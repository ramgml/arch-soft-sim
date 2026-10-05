// Workspace — palette (left) + Pixi canvas (center) + right panel with run
// controls, inspector, objectives, metrics, hint box and sandbox extras.
import { useEffect } from 'react';
import { useStore } from '../store';
import { LEVEL_HINTS } from '../hints';
import { Palette } from './Palette';
import { CanvasHost } from './CanvasHost';
import { RunControls } from './RunControls';
import { FaultsPanel } from './FaultsPanel';
import { Inspector } from './Inspector';
import { ObjectivesPanel } from './ObjectivesPanel';
import { MetricsPanel } from './MetricsPanel';
import { RunLog } from './RunLog';
import { SandboxPanel } from './SandboxPanel';

export function Workspace() {
  const route = useStore((s) => s.route);
  const scenario = useStore((s) => s.scenario);
  const openLibrary = useStore((s) => s.openLibrary);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      const st = useStore.getState();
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

  return (
    <div className="workspace">
      <Palette mode={scenario.metadata.mode} />
      <CanvasHost />
      <aside className="right-panel">
        <div className="toolbar">
          <button data-testid="back" onClick={openLibrary}>
            ← Library
          </button>
          <h1>{scenario.metadata.title}</h1>
        </div>
        <RunControls />
        <FaultsPanel />
        <Inspector />
        <ObjectivesPanel />
        <MetricsPanel />
        <RunLog />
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
