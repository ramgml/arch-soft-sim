// mc-18 — fault injection state: store actions, § 6 dangling-target cleanup on
// block deletion, and the DoD round-trip UI→YAML→UI (the sandbox export dumps
// exactly `dumpScenario(scenario)`; loading it back must not lose faults).
// The fixture graph is a valid chain so the full § 6 load validation passes.
import { describe, expect, it } from 'vitest';
import { dumpScenario, loadScenarioText } from '@praxis/schema';
import type { ScenarioFault } from '@praxis/schema';
import { useStore } from '../src/store';

const DB = 'database-3';
const SVC = 'service-2';

const FAULTS: ScenarioFault[] = [
  { at: 20_000_000, action: 'service-down', target: SVC },
  { at: 50_000_000, action: 'service-up', target: SVC },
  { at: 5_000_000, action: 'replica-down', target: DB, params: { shard: 1, replica: 0 } },
  { at: 7_000_000, action: 'partition-start', target: DB },
  { at: 27_000_000, action: 'partition-end', target: DB },
  { at: 9_000_000, action: 'replica-up', target: DB, params: { shard: 1, replica: 0 } },
];

function sandboxFaults(): ScenarioFault[] {
  const s = useStore.getState().scenario;
  if (!s) throw new Error('no scenario open');
  return s.faults;
}

/** source-1 → service-2 → sink-4, database-3 beside: valid § 6 graph. */
function openWiredSandbox(): void {
  useStore.getState().openSandbox();
  for (const type of ['source', 'service', 'database', 'sink']) useStore.getState().addBlock(type);
  const st = useStore.getState();
  st.startWire('source-1');
  st.completeWire(SVC);
  st.startWire(SVC);
  st.completeWire('sink-4');
  st.startWire(DB);
  st.completeWire('sink-4');
}

describe('fault injection store + round-trip', () => {
  it('addFault/removeFault edit scenario.faults in order', () => {
    openWiredSandbox();
    for (const f of FAULTS) useStore.getState().addFault(f);
    expect(sandboxFaults()).toStrictEqual(FAULTS);
    useStore.getState().removeFault(2);
    expect(sandboxFaults()).toHaveLength(5);
    expect(sandboxFaults().some((f) => f.action === 'replica-down')).toBe(false);
  });

  it('DoD: UI state → dumpScenario YAML → loadScenarioText preserves faults losslessly', () => {
    const scenario = useStore.getState().scenario;
    if (!scenario) throw new Error('no scenario open');
    const yaml = dumpScenario(scenario);
    const loaded = loadScenarioText(yaml);
    expect(loaded.errors).toEqual([]);
    expect(loaded.scenario?.faults).toStrictEqual(scenario.faults);
    // params survive the YAML round-trip too
    expect(loaded.scenario?.faults.find((f) => f.action === 'partition-start')).toBeDefined();
  });

  it('deleting a block drops its faults (fault-target rule stays satisfiable)', () => {
    const before = sandboxFaults().filter((f) => f.target !== SVC);
    expect(before.length).toBeGreaterThan(0);
    useStore.setState({ selection: { kind: 'block', id: SVC } });
    useStore.getState().deleteSelection();
    expect(sandboxFaults()).toStrictEqual(before);
  });
});
