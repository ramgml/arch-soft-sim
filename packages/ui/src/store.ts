// Editor state (Zustand) — routing, scenario mutations, inspector values,
// run assembly + engine message routing, sandbox + level working-state
// persistence, pack registry.
import { create } from 'zustand';
import { applyToggle, blockDecl, dumpScenario, loadScenarioText } from '@praxis/schema';
import type { Finding, LevelToggle, ObjectiveItem, PackDocument, Scenario, ScenarioFault, SharePayload, ValidationResult } from '@praxis/schema';
import type { DeadlockDiagnostics, ObjectiveResult, RunConfig, RunStatus } from '@praxis/engine';
import type { LogEvent } from '@praxis/engine';
import { BASE_FILES, CONTENT, applyContent } from './content';
import { paletteBlockDecl } from './palette';
import { modeOfAbstraction } from './profiles';
import { engine } from './engineClient';
import { playback } from './playback';
import { importPack, readPacksState, safeStorage, uninstallPack, writePacksState, type StorageLike } from './packs';
import { LOCALE_KEY, applyHtmlLang, type Locale, type Message } from './i18n';
import { markLevelSolved } from './progress';
import { clearPendingWin, readPendingWin, writePendingWin } from './pendingWin';
import { clearLevelSnapshot, loadLevelSnapshot, saveLevelSnapshot } from './levelPersist';
import { SANDBOX_DEFAULT_SEED, SANDBOX_KEY, emptySandbox } from './sandbox';
import { loadSandboxState, readSandboxBackup, saveSandboxState, storedScenarioJson } from './sandboxPersist';
import { consumeShareFragment, saveSharedState } from './sharedPersist';

export type Route =
  | { view: 'library' }
  | { view: 'glossary' }
  | { view: 'workspace'; kind: 'level'; levelId: string }
  | { view: 'workspace'; kind: 'sandbox' }
  /** Snapshot restored from a share link or a YAML import (architecture § 6) — never autosaved to the sandbox slot, it persists to its own slot (sharedPersist, task 73). */
  | { view: 'workspace'; kind: 'shared' };

export type Selection = { kind: 'block'; id: string } | { kind: 'edge'; id: string } | null;

export type ParamValue = number | boolean | string;

/** Engine § 7 run diagnostics (run:end.diagnostics, § 8.3 transport): the
 *  deadlock wait-for cycle (participants + waiter→holder edges per resource
 *  block) and the run-gate findings of an `invalid` run. The raw payload — ids
 *  and finding messages pass through untranslated (e2e contract). */
export interface RunDiagnostics {
  deadlock?: DeadlockDiagnostics;
  violations?: Finding[];
  reachedBound?: number;
}

export interface NewParamInput {
  id: string;
  type: 'int' | 'float' | 'bool' | 'enum';
  min?: number;
  max?: number;
  default: ParamValue;
  enum?: string[];
}

interface EditorState {
  route: Route;
  scenario: Scenario | null;
  /** The level snapshot as authored (§ Level toggles): every variant re-applies
   *  to this base, so switching is exact and idempotent. null in the sandbox. */
  baseScenario: Scenario | null;
  /** Active level toggle id (§ Level toggles); null = the base snapshot. */
  activeToggle: string | null;
  paramValues: Record<string, ParamValue>;
  selection: Selection;
  pendingWire: { blockId: string } | null;
  /** Undo/redo (mc-60): full-document snapshots per one gesture. `before` is
   *  the document prior to the gesture, `after` — following it; undo/redo
   *  swap the working scenario with the stored side. Cleared on any level/
   *  scenario load and on run start — history never crosses a run. */
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  /** An open drag gesture: the document at pointerdown. While set, discrete
   *  mutations record no history — the gesture commits a single entry. */
  gestureBefore: Scenario | null;
  runStatus: RunStatus | 'running' | null;
  /** Identity of the run currently attached to this workspace (§ 8.3): engine
   *  messages carrying any other runId are dropped. Null when no run is
   *  attached — including after a navigation orphaned an in-flight run. */
  activeRunId: string | null;
  /** Bumped on every run start — visualizers mount one instance per run (engine § 9). */
  runEpoch: number;
  metrics: Record<string, number>;
  objectives: ObjectiveResult[] | null;
  /** Task 79: the objective DEFINITIONS the attached results were evaluated
   *  against — the scenario.objective snapshot taken at run() start (restored
   *  with a parked win). ObjectivesPanel pairs result i with definition i HERE
   *  and never with the CURRENT scenario.objective: add/removeObjective
   *  reshapes that list under a parked run:end result and its indices stop
   *  meaning what they meant at run time. */
  runObjectiveDefs: ObjectiveItem[] | null;
  /** Task 79: the attached run results (status/metrics/objectives/log + the
   *  heat overlay they feed) predate the current document — any scenario edit
   *  (blocks, edges, params, faults, objectives…) marks them STALE so a
   *  victory banner or metric set never looks current over an edited scenario.
   *  Cleared by the next run or workspace load. */
  resultsStale: boolean;
  events: LogEvent[];
  seed: number;
  playing: boolean;
  speed: number;
  /** Active language profile (data-model § 9) — labels/hints only, null = raw ids. */
  profileId: string | null;
  /** UI locale (en/ru) — interface strings only; NOT the terminology profile
   *  above. Domain terms/statuses stay untranslated (e2e contract). */
  locale: Locale;
  /** Abstraction highlighted from the glossary (mc-21) — palette shows the
   *  related block buttons; null when nothing is picked. */
  paletteHit: string | null;
  /** Library level-list filter: 'all' or one of the six core modes */
  modeFilter: string;
  /** Active Library tab (task 83 #1) — a pref like the mode filter above; it
   *  used to live in a local useState and reset on every navigation/reload. */
  libraryTab: 'library' | 'community';
  /** Event-storming workbench (architecture § 2 Sandbox): when on, an empty
   *  canvas click places a `domain-event` sticker; `stormGroup` is the
   *  bounded-context block id whose declaration position new stickers join
   *  (membership = declaration order, data-model § 2). */
  storm: boolean;
  stormGroup: string | null;
  /** mc-62 heat map: per-block utilization overlay on the canvas. Default
   *  off — presentation only, hits/selection unchanged. */
  heat: boolean;
  /** Bumped whenever the content registry changes (pack import/removal) — components re-read CONTENT. */
  contentVersion: number;
  /** Last pack import/removal outcome note (Library Extension packs panel) as
   *  a dictionary message — the panel renders it in the active locale. */
  packNote: Message | null;
  /** Findings of the last pack import/removal (§ 8 atomic rejection → readable list). */
  packFindings: Finding[];
  /** Last share-link failure (architecture § 6) — a dead `#s=…` decode or a
   *  share refused because the scene is mid-edit. Shown app-wide (App.tsx) as a
   *  dictionary message (localized at render) until dismissed; the next
   *  navigation auto-clears it. */
  shareNote: Message | null;
  /** The findings behind shareNote — schema path/rule/message, untranslated. */
  shareErrors: Finding[];
  /** Another tab saved the shared sandbox slot while this tab holds the sandbox
   *  open (mc-56): the next save here overwrites the competing tab's copy —
   *  SandboxPanel surfaces the conflict, the tab's own next edit clears it. */
  sandboxConflict: boolean;
  /** The stored sandbox could not be restored (mc-54): the payload was
   *  unreadable and its raw bytes were backed up to praxis.sandbox.v1.bak —
   *  SandboxPanel surfaces the warning; the next openSandbox re-evaluates it. */
  sandboxNote: Message | null;
  /** A backup of an unreadable autosave is available in praxis.sandbox.v1.bak
   *  (task 73 #3) — SandboxPanel offers the explicit restore-from-backup button
   *  (restoreSandboxBackup) instead of silently dropping the work. */
  sandboxBackup: boolean;
  /** Task 71: a finished run's win is COMPUTED but not yet COUNTED —
   *  `solved:true` and the victory banner are released only once the run has
   *  been watched (the replay plays out to the end of the log) or the user
   *  confirms the result explicitly. An instant Run never solves a level. */
  winPending: boolean;
  /** The computed win has been released (watched or confirmed) — the victory
   *  banner and confetti show; `solved:true` is written (architecture § 7). */
  winReleased: boolean;
  /** Level the released win credits — null = sandbox/shared (credit nobody). */
  winLevelId: string | null;
  /** The replay of the finished run's log has played to its end — the run was
   *  WATCHED (RunControls result badge: computed → played). */
  replayDone: boolean;
  /** Engine § 7 diagnostics of the finished run (deadlock wait-for cycle /
   *  run-gate violations): what RunInspector lists and the canvas highlights.
   *  Cleared together with the rest of the run state. */
  diagnostics: RunDiagnostics | null;
  /** The engine failed mid-run or the worker died (DoD 4): the run state is
   *  reset and this localized note (i18n Message) is shown by RunControls
   *  until the next run/navigation. */
  runError: Message | null;

  openLibrary(): void;
  openLevel(levelId: string): void;
  /** «Reset level» — the explicit persistence confirmation: back to the
   *  authored snapshot and the saved working state is removed. */
  resetLevel(): void;
  openSandbox(): void;
  openShared(payload: SharePayload): void;
  /** Dismiss the share-link note (its close button). */
  dismissShareNote(): void;
  openGlossary(): void;
  /** mc-21 glossary jump: opens the sandbox with the abstraction's blocks in
   *  the palette (the mode switches for that). Task 83 #2: the jump also used
   *  to reset the saved sandbox parameter values in one silent step. When the
   *  values differ from the authored defaults the reset is gated on the
   *  `confirm` callback (the setToggle precedent): declined keeps the saved
   *  values and only the mode changes, accepted resets them knowingly. With
   *  nothing to lose (or no confirm callback) the values are never dropped. */
  openFromGlossary(abstraction: string, confirm?: () => boolean): void;
  setModeFilter(mode: string): void;
  setLibraryTab(tab: 'library' | 'community'): void;
  setMode(mode: string): void;
  addBlock(type: string): void;
  toggleStorm(): void;
  toggleHeat(): void;
  setStormGroup(id: string | null): void;
  stormPlace(x: number, y: number): void;
  moveBlock(id: string, x: number, y: number): void;
  select(selection: Selection): void;
  startWire(blockId: string): void;
  cancelWire(): void;
  completeWire(toBlockId: string): void;
  deleteSelection(): void;
  /** Undo the last editing gesture (scenario document only — run state is
   *  never rolled back). No-op on an empty stack or mid-drag. */
  undo(): void;
  redo(): void;
  /** Open a drag gesture: mutations until commitEdit() collapse into one
   *  history entry (one drag = one undo step). */
  beginEdit(): void;
  commitEdit(): void;
  setParam(id: string, value: ParamValue): void;
  /** Sandbox only: edit a placed block's catalog param (levels keep authored params). */
  setBlockParam(blockId: string, name: string, value: ParamValue): void;
  /** Switch the active level variant (§ Level toggles). The switch replaces the
   *  working document with the variant materialized over the base snapshot, so
   *  when that discards document edits (made here or restored from the working
   *  snapshot) the switch is gated on the `confirm` callback — declined means
   *  nothing changes. The switch never destroys undo/redo history: it is itself
   *  one reversible gesture (undo returns the edits and the selector together).
   *  `confirm` defaults to the native dialog where one exists (the UI passes a
   *  localized window.confirm closure). */
  setToggle(toggleId: string | null, confirm?: () => boolean): void;
  run(): void;
  /** Cancel the run in flight (Stop button): terminates the engine worker and
   *  resets the run state — the next Run starts fresh. */
  stopRun(): void;
  /** Task 71: count the computed win — the release path of `winPending`. */
  releaseWin(): void;
  setSpeed(speed: number): void;
  setProfile(profileId: string | null): void;
  /** Set the UI locale, mirror it to `document.documentElement.lang` and persist
   *  the choice (praxis.locale, best-effort); `storage` is injectable (unit
   *  tests pass a memory stub). */
  setLocale(locale: Locale, storage?: StorageLike | null): void;
  togglePlayback(): void;
  stepPlayback(): void;
  setSeed(seed: number): void;
  saveSandbox(): void;
  /** Task 73 #3: explicit recovery — salvage the backed-up bytes of an
   *  unreadable autosave (praxis.sandbox.v1.bak) back into the workspace. */
  restoreSandboxBackup(): void;
  exportSandbox(): void;
  importScenario(text: string): ValidationResult & { scenario?: Scenario };
  sharePayload(): SharePayload | null;
  addMetricObjective(metric: string, comparator: string, threshold: number): void;
  addCheckObjective(rule: string): void;
  removeObjective(index: number): void;
  addParameter(input: NewParamInput): void;
  removeParameter(index: number): void;
  addFault(fault: ScenarioFault): void;
  removeFault(index: number): void;
  /** ExtensionPack import (§ 8): atomic — on any finding nothing is registered.
   *  `readFindings` carries upload read failures (rule `pack-read`, task 83 #4:
   *  a corrupt `.tgz`, a missing `DecompressionStream`) — any of them rejects
   *  the import and lands in the findings panel instead of the console. */
  importPackFiles(docs: PackDocument[], readFindings?: Finding[]): void;
  /** ExtensionPack removal (§ 8): uninstalled/tombstoned and persisted. */
  removePack(packId: string): void;
}

function defaultsOf(scenario: Scenario): Record<string, ParamValue> {
  const values: Record<string, ParamValue> = {};
  for (const p of scenario.parameters) values[p.id] = p.default;
  return values;
}

function catalogDefaults(type: string): Record<string, ParamValue> {
  // core § 3 types and registered pack types (§ 8) both carry param decls
  const decl = paletteBlockDecl(type);
  const params: Record<string, ParamValue> = {};
  if (decl) for (const [name, p] of Object.entries(decl.params)) params[name] = p.default;
  return params;
}

function uniqueBlockId(type: string, scenario: Scenario): string {
  // block ids are kebab-case (schema): pack types drop their `<packId>/` prefix
  const base = type.includes('/') ? (type.split('/').pop() ?? type) : type;
  const taken = new Set(scenario.blocks.map((b) => b.id));
  let n = scenario.blocks.length + 1;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Task 79 DoD 1 — the stale marker every scenario mutation spreads in (via
 *  withScenario/withHistory, undo/redo, setParam/setSeed): the attached run
 *  results no longer match the document and are SHOWN as stale, never as
 *  current. The win banners go with the edit — a victory over an edited
 *  scenario must neither celebrate nor offer its confirmation; the parked
 *  computed win (pendingWin) is dropped by the subscription below so a reload
 *  cannot bring it back over the edited document. */
const STALE_RESULTS: Partial<EditorState> = {
  resultsStale: true,
  winPending: false,
  winReleased: false,
};

function withScenario(state: EditorState, mutate: (s: Scenario) => void): Partial<EditorState> {
  if (!state.scenario) return {};
  const next = structuredClone(state.scenario);
  mutate(next);
  return { scenario: next, ...STALE_RESULTS };
}

/** One reversible editing command (mc-60): the document before and after a
 *  single user gesture. Full-document snapshots — scenarios are small, and
 *  inverse-per-field commands would duplicate every mutation rule. */
interface HistoryEntry {
  before: Scenario;
  after: Scenario;
  /** Active level toggle around the gesture (§ Level toggles): a variant switch
   *  is one reversible gesture (task 73), so undo/redo restore the Variant
   *  selector together with the document. Plain document gestures record the
   *  same toggle on both sides. */
  beforeToggle: string | null;
  afterToggle: string | null;
}

/** A scenario mutation that participates in undo/redo. While a drag gesture is
 *  open (CanvasHost pointerdown→pointerup) nothing is recorded — the gesture
 *  commits one entry in commitEdit(); any new command also drops the redo
 *  stack (editing after an undo forks history, the undone branch is gone). */
function withHistory(state: EditorState, mutate: (s: Scenario) => void): Partial<EditorState> {
  if (!state.scenario) return {};
  if (state.gestureBefore) return withScenario(state, mutate);
  const before = state.scenario;
  const next = structuredClone(state.scenario);
  mutate(next);
  return {
    scenario: next,
    ...STALE_RESULTS,
    undoStack: [...state.undoStack, { before, after: next, beforeToggle: state.activeToggle, afterToggle: state.activeToggle }],
    redoStack: [],
  };
}

/** JSON with object keys in sorted order — a semantic document compare that is
 *  immune to key-order churn (a restored snapshot is schema-rebuilt and may
 *  order its keys differently from a structuredClone of the authored one). */
function canonicalJson(value: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') {
      const src = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(src).sort()) out[k] = norm(src[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(norm(value));
}

/** The document the CURRENT variant materializes (§ Level toggles) — what the
 *  workspace holds without user edits. A working document that differs from it
 *  carries work (edits made here or restored from the snapshot) that a variant
 *  switch would discard — the confirmation gate of setToggle (task 73 #1). */
function materializedVariant(state: EditorState): Scenario | null {
  const base = state.baseScenario;
  if (!base || base.kind !== 'Level' || !state.scenario) return null;
  const toggle = state.activeToggle ? base.toggles.find((t) => t.id === state.activeToggle) : undefined;
  return toggle ? applyToggle(base, toggle) : structuredClone(base);
}

/** Fallback confirmation for callers that bring none — the UI passes a
 *  localized window.confirm closure; outside the browser there is no dialog to
 *  ask and the caller opted into the switch by invoking setToggle. */
function defaultConfirm(): boolean {
  return typeof globalThis.confirm === 'function'
    ? globalThis.confirm('Switching the variant discards the edits made in this workspace. Continue?')
    : true;
}

// Run identity — the monotonic counter run() stamps into runId. Date.now()
// alone collides within a millisecond; the counter makes ids unique and ordered.
let runCounter = 0;

// In-flight run contexts: runId → the level the run was started for (null =
// sandbox/shared, which credit nobody) and the objective definitions the run
// evaluates (the scenario.objective snapshot — parked with a computed win so
// ObjectivesPanel can pair values with the thresholds they were measured
// against). Fixed at run() start so a mid-run navigation can neither steal a
// win for the level open at delivery time nor lose one for the level that was
// actually run. Entries die with their run:end.
const runContexts = new Map<string, { levelId: string | null; objectiveDefs: ObjectiveItem[] }>();

const RESET_RUN: Partial<EditorState> = {
  selection: null,
  pendingWire: null,
  // history never crosses a level/scenario load (mc-60). A variant switch is
  // NOT a load boundary anymore (task 73 #1): setToggle keeps its history and
  // overrides these two fields after spreading this reset.
  undoStack: [],
  redoStack: [],
  gestureBefore: null,
  runStatus: null,
  activeRunId: null,
  metrics: {},
  objectives: null,
  runObjectiveDefs: null,
  resultsStale: false,
  events: [],
  winPending: false,
  winReleased: false,
  winLevelId: null,
  replayDone: false,
  diagnostics: null,
  runError: null,
};

// A share-link note (dead link / refused share) never outlives the view it was
// raised on: every navigation auto-clears it (App.tsx also offers a dismiss).
const CLEAR_SHARE_NOTE: Partial<EditorState> = { shareNote: null, shareErrors: [] };

/** § Level toggles — the Variant selector is a level-workspace control only:
 *  variants are patches over a level's base document, so the sandbox (freehand)
 *  and shared/imported snapshots (no base document — openShared resets
 *  baseScenario) never expose a variant dropdown. */
export function visibleToggles(state: { route: Route; baseScenario: Scenario | null }): LevelToggle[] {
  if (state.route.view !== 'workspace' || state.route.kind !== 'level') return [];
  return state.baseScenario && state.baseScenario.kind === 'Level' ? state.baseScenario.toggles : [];
}

export const useStore = create<EditorState>()((set, get) => ({
  route: { view: 'library' },
  scenario: null,
  baseScenario: null,
  activeToggle: null,
  paramValues: {},
  selection: null,
  pendingWire: null,
  undoStack: [],
  redoStack: [],
  gestureBefore: null,
  runStatus: null,
  activeRunId: null,
  runEpoch: 0,
  metrics: {},
  objectives: null,
  runObjectiveDefs: null,
  resultsStale: false,
  events: [],
  seed: SANDBOX_DEFAULT_SEED,
  playing: false,
  speed: 1,
  profileId: null,
  locale: 'en',
  paletteHit: null,
  modeFilter: 'all',
  libraryTab: 'library',
  storm: false,
  stormGroup: null,
  heat: false,
  contentVersion: 0,
  packNote: null,
  packFindings: [],
  shareNote: null,
  shareErrors: [],
  sandboxConflict: false,
  sandboxNote: null,
  sandboxBackup: false,
  winPending: false,
  winReleased: false,
  winLevelId: null,
  replayDone: false,
  diagnostics: null,
  runError: null,

  // the share-link note is explicitly dismissible (App.tsx close button)
  dismissShareNote: () => set({ shareNote: null, shareErrors: [] }),

  openLibrary: () => {
    playback.reset();
    // navigation orphans any in-flight run: its messages must not paint into
    // whatever view is open next (the run context keeps the win attribution)
    set({ route: { view: 'library' }, playing: false, paletteHit: null, ...RESET_RUN, ...CLEAR_SHARE_NOTE });
  },

  openLevel: (levelId) => {
    const src = CONTENT.levels.get(levelId);
    if (!src) return;
    // Companion #44: the learner's working state (edits, faults, param values,
    // the active toggle) survives a reload — levelPersist validates the saved
    // snapshot and anything missing, broken or stale falls back to the
    // authored snapshot without touching the stored bytes (only resetLevel
    // confirms their removal).
    const saved = loadLevelSnapshot(levelId);
    const scenario = saved ? saved.scenario : structuredClone(src);
    // Task 71: a computed win parked for this level is restored as the
    // workspace result — still NOT counted (`solved:true` needs the explicit
    // confirmation here: the replay is gone, the log died with the navigation).
    const pending = readPendingWin(levelId);
    playback.reset();
    set({
      route: { view: 'workspace', kind: 'level', levelId },
      scenario,
      baseScenario: structuredClone(src),
      activeToggle: saved ? saved.activeToggle : null,
      paramValues: saved ? saved.paramValues : defaultsOf(scenario),
      seed: scenario.seed ?? SANDBOX_DEFAULT_SEED,
      ...RESET_RUN,
      runStatus: pending ? (pending.status as RunStatus) : null,
      objectives: pending ? pending.objectives : null,
      // task 79: the parked win carries the definitions its values were
      // measured against — the pairing survives the navigation (a legacy
      // record without them pairs as raw kinds, never as shifted neighbours)
      runObjectiveDefs: pending ? (pending.defs ?? []) : null,
      winPending: pending !== null,
      winLevelId: pending ? levelId : null,
      ...CLEAR_SHARE_NOTE,
      paletteHit: null,
      playing: false,
      storm: false,
      stormGroup: null,
      heat: false,
    });
  },

  openSandbox: () => {
    // a mode chosen in the Library carries into the fresh sandbox scenario
    const { modeFilter } = get();
    const fresh = emptySandbox();
    if (modeFilter !== 'all') fresh.metadata.mode = modeFilter;
    // mc-54: the working state is the envelope (scenario + Inspector param
    // values). An unreadable payload was backed up to praxis.sandbox.v1.bak
    // and warned about — starting fresh here must not erase it silently.
    const restored = loadSandboxState();
    const scenario = restored.state ? restored.state.scenario : fresh;
    playback.reset();
    set({
      route: { view: 'workspace', kind: 'sandbox' },
      scenario,
      baseScenario: null,
      activeToggle: null,
      paramValues: { ...defaultsOf(scenario), ...(restored.state?.params ?? {}) },
      seed: scenario.seed ?? SANDBOX_DEFAULT_SEED,
      ...RESET_RUN,
      ...CLEAR_SHARE_NOTE,
      paletteHit: null,
      playing: false,
      storm: false,
      stormGroup: null,
      heat: false,
      sandboxNote: restored.backedUp ? { key: 'sandbox.unreadable' } : null,
      sandboxBackup: restored.backedUp,
    });
  },

  openGlossary: () => {
    playback.reset();
    // navigation orphans any in-flight run (see openLibrary)
    set({ route: { view: 'glossary' }, playing: false, ...RESET_RUN, ...CLEAR_SHARE_NOTE });
  },

  // «Reset level» (companion #44): the explicit confirmation — the working
  // state returns to the authored snapshot (base + default params, toggle off)
  // and only now are the persisted bytes removed. The autosave subscription
  // below re-writes the just-reset triple inside set() — clearing AFTER it
  // leaves the key absent until the next real edit.
  resetLevel: () => {
    const st = get();
    if (st.route.view !== 'workspace' || st.route.kind !== 'level') return;
    const src = CONTENT.levels.get(st.route.levelId);
    if (!src) return;
    const scenario = structuredClone(src);
    playback.reset();
    set({
      route: st.route,
      scenario,
      baseScenario: structuredClone(src),
      activeToggle: null,
      paramValues: defaultsOf(scenario),
      seed: scenario.seed ?? SANDBOX_DEFAULT_SEED,
      ...RESET_RUN,
      paletteHit: null,
      playing: false,
      storm: false,
      stormGroup: null,
      heat: false,
    });
    clearLevelSnapshot(st.route.levelId);
  },

  // architecture § 6: a share link restores the exact triple — scenario
  // snapshot, parameter values and seed — in a dedicated workspace that does
  // not touch the saved sandbox. Level-toggle state is reset with the level:
  // a stale baseScenario/activeToggle would render a foreign Variant selector
  // whose selection replaces the shared/imported snapshot with a variant of
  // the previously visited level (applyToggle over the stale base).
  openShared: (payload) => {
    playback.reset();
    set({
      route: { view: 'workspace', kind: 'shared' },
      scenario: payload.scenario,
      baseScenario: null,
      activeToggle: null,
      paramValues: { ...defaultsOf(payload.scenario), ...payload.params },
      seed: payload.seed,
      ...RESET_RUN,
      ...CLEAR_SHARE_NOTE,
      paletteHit: null,
      playing: false,
      storm: false,
      stormGroup: null,
      heat: false,
    });
  },

  // mc-21: a glossary term click opens the sandbox with the abstraction's
  // blocks highlighted; the sandbox mode is switched so those blocks are in
  // the palette (§ 6 mode → categories). Task 83 #2: the jump used to reset
  // the restored parameter values along the way — silently, one line under
  // the mode overwrite. Parameter values that differ from the authored
  // defaults are work worth keeping: the reset asks first (`confirm`, the
  // localized window.confirm closure the Glossary passes — setToggle
  // precedent); declined the jump keeps the saved values and still opens the
  // sandbox. Nothing to lose → no prompt, no behaviour change.
  openFromGlossary: (abstraction, confirm) => {
    get().openSandbox();
    const st = get();
    if (!st.scenario) return;
    const next = structuredClone(st.scenario);
    next.metadata.mode = modeOfAbstraction(abstraction);
    const defaults = defaultsOf(st.scenario);
    const hasSavedWork = Object.entries(defaults).some(([id, d]) => st.paramValues[id] !== undefined && st.paramValues[id] !== d);
    const reset = hasSavedWork ? (confirm?.() ?? false) : true;
    set({
      scenario: next,
      paramValues: reset ? defaultsOf(next) : st.paramValues,
      paletteHit: abstraction,
    });
  },

  setModeFilter: (mode) => set({ modeFilter: mode }),

  setLibraryTab: (tab) => set({ libraryTab: tab }),

  setMode: (mode) => {
    // mode selection is saved in the scenario (§ 2 metadata.mode)
    set(withHistory(get(), (s) => {
      s.metadata.mode = mode;
    }));
  },

  addBlock: (type) => {
    const st = get();
    // palette types are clickable: core catalog (§ 3) or a loaded pack type (§ 8)
    if (!st.scenario || !paletteBlockDecl(type)) return;
    const n = st.scenario.blocks.length;
    set({
      ...withHistory(st, (s) => {
        s.blocks.push({
          id: uniqueBlockId(type, s),
          type,
          x: 80 + (n % 6) * 150,
          y: 440 + Math.floor(n / 6) * 90,
          params: catalogDefaults(type),
        });
      }),
      paletteHit: null,
    });
  },

  toggleStorm: () => set((s) => ({ storm: !s.storm, stormGroup: s.storm ? null : s.stormGroup })),

  // mc-62 heat map: pure presentation toggle — the canvas re-renders and the
  // overlay derives from store.events (no recomputation of the run)
  toggleHeat: () => set((s) => ({ heat: !s.heat })),

  setStormGroup: (id) => set({ stormGroup: id }),

  // mc-24 storming: drop a domain-event sticker at the click point. Group
  // membership is declaration order (data-model § 2): with an active group the
  // sticker is spliced right after that bounded-context block, otherwise it is
  // appended. paletteHit clears like addBlock (any block addition unhighlights).
  stormPlace: (x, y) => {
    const st = get();
    if (!st.storm || !st.scenario || !blockDecl('domain-event')) return;
    const gi = st.stormGroup
      ? st.scenario.blocks.findIndex((b) => b.id === st.stormGroup && b.type === 'bounded-context')
      : -1;
    set({
      ...withHistory(st, (s) => {
        const block = {
          id: uniqueBlockId('domain-event', s),
          type: 'domain-event',
          x: Math.max(0, Math.round(x)),
          y: Math.max(0, Math.round(y)),
          params: catalogDefaults('domain-event'),
        };
        if (gi >= 0) s.blocks.splice(gi + 1, 0, block);
        else s.blocks.push(block);
      }),
      paletteHit: null,
    });
  },

  moveBlock: (id, x, y) => {
    set(withHistory(get(), (s) => {
      const b = s.blocks.find((bl) => bl.id === id);
      if (b) {
        b.x = x;
        b.y = y;
      }
    }));
  },

  select: (selection) => set({ selection }),

  startWire: (blockId) => set({ pendingWire: { blockId } }),

  cancelWire: () => set({ pendingWire: null }),

  completeWire: (toBlockId) => {
    const st = get();
    if (!st.pendingWire || !st.scenario || st.pendingWire.blockId === toBlockId) {
      set({ pendingWire: null });
      return;
    }
    const fromBlockId = st.pendingWire.blockId;
    // task 77: a broken edge is impossible — both endpoints must be live
    // blocks (the source or the target may have been deleted or undone away
    // while the gesture was pending)
    const live = new Set(st.scenario.blocks.map((b) => b.id));
    if (!live.has(fromBlockId) || !live.has(toBlockId)) {
      set({ pendingWire: null });
      return;
    }
    let maxCounter = 0;
    for (const e of st.scenario.edges) {
      const m = /^e(\d+)$/.exec(e.id);
      if (m) maxCounter = Math.max(maxCounter, Number(m[1]));
    }
    set(
      withHistory(st, (s) => {
        s.edges.push({
          id: `e${maxCounter + 1}`,
          from: { block: fromBlockId, port: 'out' },
          to: { block: toBlockId, port: 'in' },
          delay: 0,
        });
      }),
    );
    set({ pendingWire: null });
  },

  deleteSelection: () => {
    const { selection, pendingWire } = get();
    if (!selection) return;
    set(
      withHistory(get(), (s) => {
        if (selection.kind === 'edge') {
          s.edges = s.edges.filter((e) => e.id !== selection.id);
        } else {
          s.blocks = s.blocks.filter((b) => b.id !== selection.id);
          s.edges = s.edges.filter((e) => e.from.block !== selection.id && e.to.block !== selection.id);
          // a fault with a dangling target would fail the fault-target rule (§ 6)
          s.faults = s.faults.filter((f) => f.target !== selection.id);
        }
      }),
    );
    set({
      selection: null,
      // task 77: deleting the wire source abandons the wire gesture — a stale
      // pendingWire would later complete an edge from a block that no longer
      // exists (the renderer silently drops it, the document keeps it broken)
      pendingWire: pendingWire && selection.kind === 'block' && pendingWire.blockId === selection.id ? null : pendingWire,
    });
  },

  setParam: (id, value) => set({ paramValues: { ...get().paramValues, [id]: value }, ...STALE_RESULTS }),

  setBlockParam: (blockId, name, value) => {
    const st = get();
    if (!st.scenario || st.route.view !== 'workspace' || st.route.kind !== 'sandbox') return;
    const block = st.scenario.blocks.find((b) => b.id === blockId);
    const decl = block ? blockDecl(block.type) : undefined;
    const p = decl?.params[name];
    if (!block || !p) return;
    let v: ParamValue = value;
    if (p.type === 'int' || p.type === 'float') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return;
      // clamp into the catalog range (§ 3: ranges are the contract)
      let n: number = value;
      if (p.min !== undefined) n = Math.max(p.min, n);
      if (p.max !== undefined) n = Math.min(p.max, n);
      v = p.type === 'int' ? Math.round(n) : n;
    }
    set(
      withHistory(st, (s) => {
        const b = s.blocks.find((x) => x.id === blockId);
        if (b) b.params = { ...b.params, [name]: v };
      }),
    );
  },

  // § Level toggles: a variant is a patch over the BASE snapshot, so switching
  // re-derives the working snapshot from `baseScenario` (edits to blocks/edges
  // since opening are discarded — task 73 #1: behind a confirmation, and
  // recoverable with undo; parameter values persist — `parameters` are shared
  // by all variants). Pre-run control: refused while a run is in flight.
  setToggle: (toggleId, confirm) => {
    const st = get();
    const base = st.baseScenario;
    if (st.route.view !== 'workspace' || st.route.kind !== 'level') return;
    if (!base || base.kind !== 'Level' || !st.scenario || st.runStatus === 'running') return;
    // re-selecting the active variant changes nothing — no prompt, no history
    if (toggleId === st.activeToggle) return;
    const toggle = toggleId === null ? undefined : base.toggles.find((t) => t.id === toggleId);
    if (toggleId !== null && !toggle) return;
    // Task 73 #1: the switch re-derives the document from the base snapshot,
    // discarding edits — when the working document carries work the switch is
    // gated on an explicit confirmation. Declined: scenario, history and the
    // selector all stay exactly as they were.
    const pristine = materializedVariant(st);
    const discardsWork = pristine !== null && canonicalJson(pristine) !== canonicalJson(st.scenario);
    if (discardsWork && !(confirm ?? defaultConfirm)()) return;
    const scenario = toggle ? applyToggle(base, toggle) : structuredClone(base);
    playback.reset();
    set({
      scenario,
      activeToggle: toggleId,
      ...RESET_RUN,
      // Task 73 #1: the switch never erases history — it is itself one
      // reversible gesture, so undo returns the confirmed-away edits AND the
      // previous variant selection; redo stays reachable.
      undoStack: [
        ...st.undoStack,
        { before: st.scenario, after: scenario, beforeToggle: st.activeToggle, afterToggle: toggleId },
      ],
      redoStack: st.redoStack,
    });
  },

  run: () => {
    const st = get();
    const { scenario, paramValues, seed, route } = st;
    if (!scenario) return;
    // Pre-run guard: one run at a time — a second Run while a run is in flight
    // is refused (the Run button is disabled for the same reason).
    if (st.runStatus === 'running' || st.activeRunId !== null) return;
    const params: Record<string, ParamValue> = {};
    for (const p of scenario.parameters) params[p.id] = paramValues[p.id] ?? p.default;
    // § 8 presets from the loaded content: a preset block type runs as its base
    // type with the pinned params (RunConfig.presets, engine § 8)
    const presets = new Map<string, { extendsType?: string; params: Record<string, { default: number | boolean | string }> }>();
    for (const [id, decl] of CONTENT.ctx.blockTypes) {
      if (!decl.extendsType) continue;
      const pinned: Record<string, { default: number | boolean | string }> = {};
      for (const [name, p] of Object.entries(decl.params)) pinned[name] = { default: p.default };
      presets.set(id, { extendsType: decl.extendsType, params: pinned });
    }
    const runId = `run-${Date.now()}-${++runCounter}`;
    const config: RunConfig = {
      runId,
      scenario: structuredClone(scenario),
      params,
      seed: scenario.seed ?? seed ?? SANDBOX_DEFAULT_SEED,
      until: scenario.until ?? 'completion',
      deadline: scenario.deadline,
      presets,
    };
    // Win attribution is fixed HERE, in the run context — never read from the
    // route at run:end delivery time. Sandbox/shared runs credit nobody.
    const levelId = route.view === 'workspace' && route.kind === 'level' ? route.levelId : null;
    runContexts.set(runId, { levelId, objectiveDefs: structuredClone(scenario.objective) });
    // Task 71: a fresh run supersedes any parked computed win for this level —
    // the new result replaces the old one.
    if (levelId !== null) clearPendingWin(levelId);
    playback.reset();
    // The fresh run owns the store: metrics/events of the previous run must
    // not survive into it (before the first batch only this run may show).
    // History too (mc-60) — a run is a load-equivalent boundary: undo must
    // never roll the document back under a completed or in-flight run.
    set({
      activeRunId: runId,
      runStatus: 'running',
      runEpoch: get().runEpoch + 1,
      objectives: null,
      runObjectiveDefs: structuredClone(scenario.objective),
      resultsStale: false,
      metrics: {},
      events: [],
      playing: false,
      winPending: false,
      winReleased: false,
      winLevelId: null,
      replayDone: false,
      undoStack: [],
      redoStack: [],
      gestureBefore: null,
      diagnostics: null,
      runError: null,
    });
    engine.run(config);
  },

  // DoD 3: Stop cancels the run in flight. The engine is synchronous inside
  // its worker, so the cancellation is a worker terminate (engineClient.stop) —
  // no further messages of this run can arrive. Run state goes back to idle
  // and the next Run starts fresh; the aborted run computes nothing.
  stopRun: () => {
    const st = get();
    if (st.runStatus !== 'running' || st.activeRunId === null) return;
    engine.stop();
    runContexts.delete(st.activeRunId);
    playback.reset();
    set({
      runStatus: null,
      activeRunId: null,
      metrics: {},
      objectives: null,
      runObjectiveDefs: null,
      resultsStale: false,
      events: [],
      playing: false,
      winPending: false,
      winReleased: false,
      winLevelId: null,
      replayDone: false,
      diagnostics: null,
      runError: null,
    });
  },

  // Task 71: count the computed win — the ONLY place `solved:true` is written.
  // Reached by watching the replay to the end of the log or by the explicit
  // confirmation in RunControls; an instant Run alone never gets here.
  // Sandbox/shared runs (winLevelId null) release the banner but credit nobody.
  releaseWin: () => {
    const st = get();
    if (!st.winPending) return;
    const levelId = st.winLevelId;
    if (levelId !== null) {
      markLevelSolved(levelId);
      clearPendingWin(levelId);
    }
    set({ winPending: false, winReleased: true });
  },

  setSpeed: (speed) => {
    playback.setSpeed(speed);
    set({ speed });
  },

  // Labels/hints only (§ 9) — engine semantics and run outcomes are unaffected.
  setProfile: (profileId) => set({ profileId }),

  setLocale: (locale, storage = safeStorage()) => {
    set({ locale });
    // html lang follows the active locale (a11y: screen readers pick the voice
    // from it) — the same path serves a live switch and the initLocale boot
    applyHtmlLang(locale);
    try {
      storage?.setItem(LOCALE_KEY, locale);
    } catch {
      // storage unavailable (private mode) — locale persistence is best-effort
    }
  },

  togglePlayback: () => {
    playback.toggle();
    set({ playing: playback.playing });
  },

  stepPlayback: () => {
    // one paused frame of sim time (pauses the replay — manual control);
    // no-op until a log is loaded
    playback.step();
    set({ playing: playback.playing });
  },

  setSeed: (seed) => {
    // The seed is a non-negative integer everywhere in the contract
    // (determinism): a negative value used to reach the sandbox autosave
    // through scenario.seed and make the envelope fail schema validation on
    // restore — wiping the sandbox on reload (task 73 #3). Clamp at the single
    // entry point; the input adds min=0 on top.
    const value = Number.isFinite(seed) ? Math.max(0, Math.trunc(seed)) : 0;
    // the effective run seed (run() resolution) — an edit like any other
    set({ seed: value, ...STALE_RESULTS });
    const st = get();
    if (st.route.view === 'workspace' && st.route.kind === 'sandbox' && st.scenario) {
      set(withScenario(st, (s) => {
        s.seed = value;
      }));
    }
  },

  saveSandbox: () => {
    const { scenario, paramValues } = get();
    // the sandbox slot holds a sandbox document (the Save button is
    // sandbox-only) — a level/shared document never lands there
    if (!scenario || scenario.kind !== 'SandboxScenario') return;
    saveSandboxState({ scenario, params: paramValues });
  },

  // Task 73 #3: the explicit recovery of an unreadable autosave. The salvage
  // (readSandboxBackup) may repair what the silent restore path must not
  // (unknown fields from a newer version, out-of-range scalars); when nothing
  // is recoverable the workspace stays as-is, the note explains and the .bak
  // bytes are never deleted.
  restoreSandboxBackup: () => {
    const st = get();
    if (st.route.view !== 'workspace' || st.route.kind !== 'sandbox') return;
    const restored = readSandboxBackup();
    if (!restored) {
      set({ sandboxNote: { key: 'sandbox.restoreFailed' }, sandboxBackup: true });
      return;
    }
    playback.reset();
    set({
      route: st.route,
      scenario: restored.scenario,
      baseScenario: null,
      activeToggle: null,
      paramValues: { ...defaultsOf(restored.scenario), ...restored.params },
      seed: restored.scenario.seed ?? SANDBOX_DEFAULT_SEED,
      ...RESET_RUN,
      paletteHit: null,
      playing: false,
      storm: false,
      stormGroup: null,
      heat: false,
      sandboxNote: null,
      sandboxBackup: false,
    });
  },

  exportSandbox: () => {
    const { scenario } = get();
    if (!scenario) return;
    const blob = new Blob([dumpScenario(scenario)], { type: 'text/yaml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sandbox.yaml';
    a.click();
    URL.revokeObjectURL(url);
  },

  // YAML import (file/paste) — strict schema + graph validation (data-model
  // § 6): findings go back to the caller for display and the scene is replaced
  // only when the document is fully valid.
  importScenario: (text) => {
    const res = loadScenarioText(text, CONTENT.ctx);
    if (res.ok && res.scenario) {
      get().openShared({ scenario: res.scenario, params: {}, seed: res.scenario.seed ?? SANDBOX_DEFAULT_SEED });
    }
    return res;
  },

  // The triple a shareable URL carries (architecture § 6): snapshot = current
  // scenario, params = the effective Inspector values (same resolution run()
  // uses), seed = the effective run seed.
  sharePayload: () => {
    const { scenario, paramValues, seed } = get();
    if (!scenario) return null;
    const params: Record<string, ParamValue> = {};
    for (const p of scenario.parameters) params[p.id] = paramValues[p.id] ?? p.default;
    return { scenario, params, seed: scenario.seed ?? seed ?? SANDBOX_DEFAULT_SEED };
  },

  addMetricObjective: (metric, comparator, threshold) => {
    set(withHistory(get(), (s) => {
      s.objective.push({ kind: 'metric', metric: { metric, comparator, threshold } });
    }));
  },

  addCheckObjective: (rule) => {
    set(withHistory(get(), (s) => {
      s.objective.push({ kind: 'check', rule });
    }));
  },

  removeObjective: (index) => {
    set(withHistory(get(), (s) => {
      s.objective.splice(index, 1);
    }));
  },

  addParameter: (input) => {
    set(withHistory(get(), (s) => {
      s.parameters.push({
        id: input.id,
        label: input.id,
        type: input.type,
        ...(input.min !== undefined ? { min: input.min } : {}),
        ...(input.max !== undefined ? { max: input.max } : {}),
        ...(input.type === 'enum' && input.enum?.length ? { enum: input.enum } : {}),
        default: input.default,
      });
    }));
  },

  removeParameter: (index) => {
    set(withHistory(get(), (s) => {
      s.parameters.splice(index, 1);
    }));
  },

  addFault: (fault) => {
    set(withHistory(get(), (s) => {
      s.faults.push(fault);
    }));
  },

  removeFault: (index) => {
    set(withHistory(get(), (s) => {
      s.faults.splice(index, 1);
    }));
  },

  // mc-60: full-document snapshot undo/redo. A new command clears the redo
  // stack (withHistory); undo/redo swap the working document with the stored
  // side and move the entry between stacks. Run state (metrics/events/status)
  // is never touched — history is editing-only and dies on any load or run.
  undo: () => {
    const st = get();
    const entry = st.undoStack[st.undoStack.length - 1];
    if (!entry || !st.scenario || st.gestureBefore) return;
    set({
      scenario: structuredClone(entry.before),
      ...STALE_RESULTS,
      // the Variant selector rewinds with the document (task 73 #1)
      activeToggle: entry.beforeToggle,
      undoStack: st.undoStack.slice(0, -1),
      // the same canonical entry returns to the redo stack
      redoStack: [...st.redoStack, { before: entry.before, after: entry.after, beforeToggle: entry.beforeToggle, afterToggle: entry.afterToggle }],
    });
  },

  redo: () => {
    const st = get();
    const entry = st.redoStack[st.redoStack.length - 1];
    if (!entry || !st.scenario || st.gestureBefore) return;
    set({
      scenario: structuredClone(entry.after),
      ...STALE_RESULTS,
      activeToggle: entry.afterToggle,
      redoStack: st.redoStack.slice(0, -1),
      // the same canonical entry returns to the undo stack — undo of a redo
      // must restore the pre-redo document (entry.before), not the redone one
      undoStack: [...st.undoStack, { before: entry.before, after: entry.after, beforeToggle: entry.beforeToggle, afterToggle: entry.afterToggle }],
    });
  },

  beginEdit: () => {
    const st = get();
    if (!st.scenario || st.gestureBefore) return;
    set({ gestureBefore: st.scenario });
  },

  // One drag = one entry: only a document different from the gesture start
  // pushes history (a click-without-move on a block leaves no undo step).
  commitEdit: () => {
    const st = get();
    const before = st.gestureBefore;
    if (!before) return;
    const changed = !!st.scenario && JSON.stringify(before) !== JSON.stringify(st.scenario);
    set(
      changed && st.scenario
        ? {
            gestureBefore: null,
            undoStack: [...st.undoStack, { before, after: st.scenario, beforeToggle: st.activeToggle, afterToggle: st.activeToggle }],
            redoStack: [],
          }
        : { gestureBefore: null },
    );
  },

  // ExtensionPack import (data-model § 8) — the uploaded documents register as
  // one pack against the loaded content; atomic refusal keeps both the registry
  // and the persisted state untouched, findings go to the Library panel.
  importPackFiles: (docs, readFindings = []) => {
    // task 83 #4: unreadable upload bytes (a corrupt `.tgz`, no
    // DecompressionStream, a File read failure) reject the import atomically,
    // with the read findings listed — the PackPanel renders rule `pack-read`
    // through the localized packs.readError message.
    if (readFindings.length > 0) {
      set({ packNote: { key: 'pack.importRejected' }, packFindings: readFindings });
      return;
    }
    const storage = safeStorage();
    const res = importPack(docs, BASE_FILES, readPacksState(storage), new Set(CONTENT.packs.keys()));
    if (res.ok && res.content) {
      writePacksState(storage, res.state);
      applyContent(res.content);
      set({
        contentVersion: get().contentVersion + 1,
        packNote: { key: 'pack.installed', params: { id: res.packId ?? '' } },
        packFindings: res.findings,
      });
    } else {
      set({ packNote: { key: 'pack.importRejected' }, packFindings: res.findings });
    }
  },

  removePack: (packId) => {
    const storage = safeStorage();
    const res = uninstallPack(packId, BASE_FILES, readPacksState(storage));
    if (res.ok && res.content) {
      writePacksState(storage, res.state);
      applyContent(res.content);
      set({
        contentVersion: get().contentVersion + 1,
        packNote: { key: 'pack.removed', params: { id: packId } },
        packFindings: res.findings,
      });
    } else {
      set({ packNote: { key: 'pack.removalRejected', params: { id: packId } }, packFindings: res.findings });
    }
  },
}));

// Engine message routing (§ 8.3) — every message carries the runId of the run
// that produced it, and only the run attached to the workspace may touch the
// store. A run orphaned by a navigation (open*) is detached from the store but
// keeps its run context: its run:end parks the computed win for the level
// captured at run() start (pendingWin) — never for the level open at delivery
// time — and an orphaned win is never counted blindly (task 71: `solved:true`
// requires watching the run or confirming it). runIds that belong to no
// in-flight run are dropped outright. Status badge, objectives and metrics
// update on EVERY run:end / metrics:batch of the attached run (winning or not).

/** The win condition — shared by run:end progress attribution and the
 *  RunControls "Level complete" banner: the terminal status `completed` and
 *  every objective satisfied (a run with no objectives proves nothing). */
export function isWin(status: string | null, objectives: readonly ObjectiveResult[] | null): boolean {
  return status === 'completed' && (objectives?.length ?? 0) > 0 && objectives!.every((o) => o.satisfied);
}

/** Task 79: are run results actually attached to the workspace? Stale marking
 *  (and the badges derived from it) only means something when there is a run
 *  result to go stale — a bare edit in an idle workspace has nothing to mark. */
export function resultsPresent(s: {
  runStatus: RunStatus | 'running' | null;
  objectives: ObjectiveResult[] | null;
  events: LogEvent[];
  metrics: Record<string, number>;
}): boolean {
  return s.runStatus !== null || s.objectives !== null || s.events.length > 0 || Object.keys(s.metrics).length > 0;
}

engine.on({
  batch: (m) => {
    if (m.runId !== useStore.getState().activeRunId) return;
    useStore.setState({ metrics: m.metrics });
  },
  events: (m) => {
    const st = useStore.getState();
    if (m.runId !== st.activeRunId) return;
    const events = m.events as LogEvent[];
    playback.load(events, st.scenario?.blocks ?? []);
    // autoplay the fresh log — unless the user paused playback explicitly
    playback.autoplay();
    useStore.setState({ events, playing: playback.playing });
  },
  end: (m) => {
    const ctx = runContexts.get(m.runId);
    if (!ctx) return; // foreign run id — nothing of ours
    runContexts.delete(m.runId);
    const objectives = m.objectives as ObjectiveResult[];
    // Engine § 7 diagnostics ride along run:end: the deadlock wait-for cycle
    // (waiter/holder/blockId + participants) and the run-gate violations of an
    // `invalid` run. Stored as-is for the RunInspector list and the canvas
    // highlight (DoD 1/2) — ids stay untranslated.
    const diagnostics = (m.diagnostics as RunDiagnostics | undefined) ?? null;
    // Task 71: a win is COMPUTED here but NOT counted — `solved:true`
    // (architecture § 7) is written only when the run has been watched (the
    // replay plays out to the end of the log) or the user confirms the result
    // explicitly. The computed win is parked per level (pendingWin) so a
    // navigation or reload cannot lose it; attribution comes from the run
    // context fixed at run() start, and sandbox/shared runs (levelId null)
    // credit nobody.
    const st = useStore.getState();
    // Task 79: an edit made while the run was in flight leaves the results
    // STALE — the run evaluated the pre-edit snapshot — so its win neither
    // parks nor releases over the edited document (the stale flag survives
    // this delivery: RunControls gates the win banners behind it).
    const stale = m.runId === st.activeRunId && st.resultsStale;
    const win = isWin(m.status, objectives) && !stale;
    if (win && ctx.levelId !== null) {
      writePendingWin({
        levelId: ctx.levelId,
        status: m.status,
        objectives,
        defs: ctx.objectiveDefs,
        at: new Date().toISOString(),
      });
    }
    if (m.runId !== st.activeRunId) return; // orphaned run — parked above, never credited blindly
    // The log is complete — the replay is NOT: the dots keep animating to the
    // end of the log and all go out there (fix #32 residue dies with the last
    // waypoint, not by wiping the timeline the moment it loaded — that used to
    // teleport `vt` and leave Speed/Pause/Step dead). `vt` parks at endT only
    // once the replay has factually finished, so the sticky fault highlight
    // (e2e faults.spec.ts) keeps its meaning.
    useStore.setState({
      runStatus: m.status as RunStatus,
      objectives,
      diagnostics,
      activeRunId: null,
      runError: null,
      winPending: win,
      winReleased: false,
      winLevelId: ctx.levelId,
      replayDone: playback.playedOut,
    });
    playback.finish();
    // a log with nothing to play (empty/zero-length) has no viewing to offer:
    // the result stays "computed" until confirmed; a replay that already
    // played out between the log:events and run:end messages counts as watched
    if (win && playback.playedOut) useStore.getState().releaseWin();
    useStore.setState({ playing: playback.playing });
  },
  // DoD 4: the engine failed mid-run (a thrown primitive) or the worker died
  // (onerror). The run never finished — the run state is RESET to idle and a
  // localized note (Message) is parked for RunControls; without this the store
  // would stay `running` until a reload. Orphaned runs paint nothing here.
  error: (m) => {
    const ctx = runContexts.get(m.runId);
    if (ctx) runContexts.delete(m.runId);
    const st = useStore.getState();
    if (m.runId !== st.activeRunId) return; // foreign/orphaned run — not ours
    playback.reset();
    useStore.setState({
      runStatus: null,
      activeRunId: null,
      metrics: {},
      objectives: null,
      events: [],
      playing: false,
      winPending: false,
      winReleased: false,
      winLevelId: null,
      replayDone: false,
      diagnostics: null,
      runObjectiveDefs: null,
      resultsStale: false,
      runError: { key: 'run.engineError', params: { error: m.error } },
    });
  },
});

// The replay played out to the end of the log — the run has been WATCHED
// (task 71): the result flips to `played` and a computed win is counted.
playback.onDone = () => {
  useStore.setState({ replayDone: true });
  useStore.getState().releaseWin();
};

// Sandbox autosave — every working-state change (document or Inspector param
// values, mc-54) while the sandbox workspace is open, persisted as one
// envelope (sandboxPersist). Selection/run/playback churn keeps both
// references and writes nothing; the flag reset below is such a churn-only
// set (no second write).
useStore.subscribe((state, prev) => {
  if (state.route.view !== 'workspace' || state.route.kind !== 'sandbox' || !state.scenario) return;
  if (state.scenario === prev.scenario && state.paramValues === prev.paramValues) return;
  if (state.scenario.kind !== 'SandboxScenario') return;
  saveSandboxState({ scenario: state.scenario, params: state.paramValues });
  if (state.sandboxConflict) useStore.setState({ sandboxConflict: false });
});

// Shared/imported workspace autosave (task 73 #2): a `shared` route (share
// link, YAML import, community open) used to persist NOWHERE — F5 threw the
// whole session away. The working triple (scenario + params + seed) now
// autosaves to its own slot (sharedPersist) on open — so an imported snapshot
// survives a reload even untouched — and on every change afterwards.
useStore.subscribe((state, prev) => {
  if (state.route.view !== 'workspace' || state.route.kind !== 'shared' || !state.scenario) return;
  const loaded = state.route !== prev.route; // openShared — a load, not an edit
  if (loaded) {
    // the load itself seeds the record (a share link / import has no other
    // source to reload from) but keeps its URL — the link still owns it
    saveSharedState({ scenario: state.scenario, params: state.paramValues, seed: state.seed });
    return;
  }
  if (state.scenario === prev.scenario && state.paramValues === prev.paramValues && state.seed === prev.seed) return;
  const saved = saveSharedState({ scenario: state.scenario, params: state.paramValues, seed: state.seed });
  // an edit diverges the session from a stale #s= fragment: the link would
  // re-open its ORIGINAL payload on reload and clobber this record, so once
  // the edit is safely persisted the link is consumed (URL cleaned, not
  // navigated). Without a successful save the link stays — the safer fallback.
  if (saved) consumeShareFragment();
});

// Cross-tab sandbox conflict (mc-56): `praxis.sandbox.v1` is one shared
// document, and a competing tab's autosave silently overwrites this tab's
// copy (last-writer-wins — no merge semantics for a scenario document). A
// storage event from another tab while the sandbox is open raises a visible
// conflict note (SandboxPanel) instead of failing silently; the tab's own
// next document change (autosave above) clears it.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== SANDBOX_KEY) return;
    const st = useStore.getState();
    if (st.route.view !== 'workspace' || st.route.kind !== 'sandbox' || !st.scenario) return;
    if (st.sandboxConflict) return;
    let saved: string | null = null;
    try {
      // compare documents, not envelope wrappers (mc-54) — a params-only
      // change in the other tab is not a document conflict
      saved = storedScenarioJson(localStorage.getItem(SANDBOX_KEY));
    } catch {
      return; // storage unavailable — nothing to compare against
    }
    if (saved !== null && saved !== JSON.stringify(st.scenario)) useStore.setState({ sandboxConflict: true });
  });
}

// Level working-state autosave (companion #44) — the same store-change trigger
// as the sandbox autosave above: every change to the persisted triple
// (scenario + paramValues + activeToggle) while a level workspace is open
// snapshots it per levelId (levelPersist: validated restore, LRU-capped).
// Route transitions are LOADS (openLevel restores or falls back to the authored
// snapshot) and never write — a broken or stale record keeps its bytes until
// the explicit «Reset level» confirms their removal.
useStore.subscribe((state, prev) => {
  if (state.route.view !== 'workspace' || state.route.kind !== 'level' || !state.scenario) return;
  if (state.route !== prev.route) return; // open*/navigation — a load, not an edit
  if (
    state.scenario === prev.scenario &&
    state.paramValues === prev.paramValues &&
    state.activeToggle === prev.activeToggle
  ) {
    return; // selection/run/playback churn — not a working-state change
  }
  saveLevelSnapshot(state.route.levelId, {
    scenario: state.scenario,
    paramValues: state.paramValues,
    activeToggle: state.activeToggle,
  });
});

// Task 79: an edit under a parked computed win invalidates it — the confirm
// banner must not come back (openLevel restore) looking current over the
// edited scenario. Only the EDIT transition (the resultsStale flip) drops the
// record: navigation keeps the parked win (run-identity), and releaseWin()/
// run() clear it on their own paths.
useStore.subscribe((state, prev) => {
  if (!state.resultsStale || prev.resultsStale) return;
  if (prev.winPending && prev.winLevelId !== null) clearPendingWin(prev.winLevelId);
});
