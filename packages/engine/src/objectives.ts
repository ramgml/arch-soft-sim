// § 5.3 / § 8.3 objective evaluation — engine § 5 (objectives decided at run
// end) and data-model.md § 7 (core check rules). Everything here is a pure,
// deterministic function of the objective item and the graph/metric snapshot
// (§ 9 static scan); `when` conditions are handled by the run loop, not here.
// Check evaluators additionally report `details` — the violating edges
// `[{edgeId, from, to}]` (engine § 8.3), the "list of violating edges" that
// data-model § 7 promises.

import type {
  ObjectiveCheckDetail,
  ObjectiveEnv,
  ObjectiveEvalResult,
  ObjectiveEvaluatorRegistry,
  ObjectiveItemView,
} from './registries.js';

type GraphEdge = ObjectiveEnv['graph']['edges'][number];

// ---- kind: metric ------------------------------------------------------------
// item.metric = { metric, comparator, threshold, window? }; the value comes from
// ObjectiveEnv.metricValue (window = trailing window ending at run end, § 5.3;
// absent window → whole run). An unknown metric id yields NaN → not satisfied;
// an unknown comparator or a missing metric spec cannot hold.

const COMPARATORS: Record<string, (value: number, threshold: number) => boolean> = {
  '<=': (value, threshold) => value <= threshold,
  '>=': (value, threshold) => value >= threshold,
  '==': (value, threshold) => value === threshold,
};

function evaluateMetricItem(item: ObjectiveItemView, env: ObjectiveEnv): ObjectiveEvalResult {
  const spec = item.metric;
  if (!spec) return { satisfied: false, value: Number.NaN };
  const value = env.metricValue(spec.metric, spec.window);
  const compare = COMPARATORS[spec.comparator];
  return { satisfied: compare !== undefined && compare(value, spec.threshold), value };
}

// ---- kind: check — shared helpers ---------------------------------------------

/** Structural clean markers (data-model § 3, category `clean`). */
const PORT = 'port';
const ADAPTER = 'adapter';
const LAYER = 'layer';
/** Context marker and the only legal cross-context bridges (data-model § 7). */
const BOUNDED_CONTEXT = 'bounded-context';
const DOMAIN_EVENT = 'domain-event';
/** Static string-keyed lookup: which block types legally bridge contexts. */
const BRIDGES: Record<string, true> = { [DOMAIN_EVENT]: true, [PORT]: true };

function intParam(params: Record<string, number | boolean | string>, name: string, fallback: number): number {
  const raw = params[name];
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw;
  if (typeof raw === 'string' && raw !== '' && Number.isInteger(Number(raw))) return Number(raw);
  return fallback;
}

// ---- check: dependency-rule (data-model § 7) ----------------------------------
// An edge may go only INWARD: adapter → port → domain blocks; a layer with
// level = L may depend only on layers with a smaller level. Violations (exactly
// these three classes; other port-wiring mistakes are schema-validation § 6
// rule 2 territory):
//   1. domain → port (a non-clean block calling a port)
//   2. port → adapter
//   3. layer (level L) → layer with level ≥ L
// The violating edges are the report (§ 8.3 details); value = number of
// violating edges; satisfied = value === 0.

function dependencyViolatingEdges(graph: ObjectiveEnv['graph']): GraphEdge[] {
  const byId = new Map(graph.blocks.map((b) => [b.id, b]));
  const violating: GraphEdge[] = [];
  for (const edge of graph.edges) {
    const from = byId.get(edge.from.block);
    const to = byId.get(edge.to.block);
    if (!from || !to) continue; // dangling endpoints are a § 6 rule 2 finding, not a check violation
    // the three classes are mutually exclusive → at most one entry per edge
    if (to.type === PORT && from.type !== PORT && from.type !== ADAPTER && from.type !== LAYER) violating.push(edge); // domain → port
    else if (from.type === PORT && to.type === ADAPTER) violating.push(edge); // port → adapter
    else if (from.type === LAYER && to.type === LAYER && intParam(to.params, 'level', 0) >= intParam(from.params, 'level', 0)) {
      violating.push(edge); // level ≥ L
    }
  }
  return violating;
}

// ---- check: context-isolation (data-model § 7) ---------------------------------
// Direct edges between blocks of different bounded-contexts are forbidden; the
// only legal cross-context paths go through domain-event / port. Additionally a
// source→sink path crossing more than `maxCrossCallsPerUseCase` context
// boundaries is a violation (paths enumerated in DFS order of declared edges),
// and at least `minContexts` bounded-contexts must exist.
//
// ObjectiveEnv.graph carries only {id, type, params} — no canvas geometry and
// no containment lists — so context membership uses the documented pragmatic
// rule: contexts are identified by `bounded-context` blocks that declare a
// string `params.name` (they have no ports and are markers, never members);
// scanning blocks in declaration order, every other block belongs to the
// nearest enclosing named bounded-context declared before it. Blocks declared
// before the first named context belong to NO context, and a graph without any
// named bounded-context has no membership at all. A crossing edge u→v (both
// endpoints in distinct defined contexts) is "direct" — a violation — unless it
// is bridged, i.e. u or v is a `domain-event` / `port`.
//
// value = violating edges + violating paths (crossings > limit) + (context
// count < minContexts ? 1 : 0); satisfied = value === 0. `details` carries the
// edge-level violations only (the direct cross-context edges); paths and the
// minContexts shortfall have no edge representation.

interface ContextInfo {
  /** block id → context name (undefined = belongs to no context) */
  membership: Map<string, string | undefined>;
  contextCount: number;
}

function contextInfo(graph: ObjectiveEnv['graph']): ContextInfo {
  const membership = new Map<string, string | undefined>();
  let current: string | undefined;
  let contextCount = 0;
  for (const block of graph.blocks) {
    if (block.type === BOUNDED_CONTEXT) {
      const name = block.params['name'];
      if (typeof name === 'string') {
        current = name;
        contextCount += 1;
      }
      continue; // markers are never members
    }
    membership.set(block.id, current);
  }
  return { membership, contextCount };
}

function contextIsolation(
  graph: ObjectiveEnv['graph'],
  params: Record<string, number | boolean | string>,
): { violations: number; edges: GraphEdge[] } {
  const maxCross = intParam(params, 'maxCrossCallsPerUseCase', 2);
  const minContexts = intParam(params, 'minContexts', 0);
  const { membership, contextCount } = contextInfo(graph);
  const byId = new Map(graph.blocks.map((b) => [b.id, b]));

  let violations = 0;
  const edges: GraphEdge[] = [];
  for (const edge of graph.edges) {
    const from = byId.get(edge.from.block);
    const to = byId.get(edge.to.block);
    if (!from || !to) continue;
    const cf = membership.get(from.id);
    const ct = membership.get(to.id);
    if (cf === undefined || ct === undefined || cf === ct) continue;
    if (!BRIDGES[from.type] && !BRIDGES[to.type]) {
      violations += 1; // direct cross-context edge
      edges.push(edge);
    }
  }
  if (contextCount < minContexts) violations += 1;

  // source→sink paths: DFS from every block without incoming edges (declaration
  // order), out-neighbors in declared-edge order; only simple paths (cycles are
  // cut by the on-path set). Every terminal step counts as one path.
  const outEdges = new Map<string, GraphEdge[]>();
  const inDegree = new Map<string, number>();
  for (const edge of graph.edges) {
    const list = outEdges.get(edge.from.block);
    if (list) list.push(edge);
    else outEdges.set(edge.from.block, [edge]);
    inDegree.set(edge.to.block, (inDegree.get(edge.to.block) ?? 0) + 1);
  }
  let violatingPaths = 0;
  const walk = (blockId: string, crossings: number, onPath: Set<string>): void => {
    const nexts = (outEdges.get(blockId) ?? []).filter((e) => !onPath.has(e.to.block));
    if (nexts.length === 0) {
      if (crossings > maxCross) violatingPaths += 1;
      return;
    }
    for (const edge of nexts) {
      const cf = membership.get(blockId);
      const ct = membership.get(edge.to.block);
      const nextCrossings = cf !== undefined && ct !== undefined && cf !== ct ? crossings + 1 : crossings;
      onPath.add(edge.to.block);
      walk(edge.to.block, nextCrossings, onPath);
      onPath.delete(edge.to.block);
    }
  };
  for (const block of graph.blocks) {
    if ((inDegree.get(block.id) ?? 0) !== 0) continue;
    walk(block.id, 0, new Set([block.id]));
  }
  violations += violatingPaths;

  return { violations, edges };
}

// ---- kind: check dispatch ------------------------------------------------------

/** § 8.3 details entry for one violating edge (`from`/`to` = block ids). */
function edgeDetail(edge: GraphEdge): ObjectiveCheckDetail {
  return { edgeId: edge.id, from: edge.from.block, to: edge.to.block };
}

function evaluateCheckItem(item: ObjectiveItemView, env: ObjectiveEnv): ObjectiveEvalResult {
  switch (item.rule) {
    case 'dependency-rule': {
      const edges = dependencyViolatingEdges(env.graph);
      return { satisfied: edges.length === 0, value: edges.length, details: edges.map(edgeDetail) };
    }
    case 'context-isolation': {
      const { violations, edges } = contextIsolation(env.graph, item.params ?? {});
      return { satisfied: violations === 0, value: violations, details: edges.map(edgeDetail) };
    }
    default:
      return { satisfied: false, value: 0 }; // unknown rule cannot hold (mirrors the missing-evaluator branch)
  }
}

// ---- registration (§ 9) ---------------------------------------------------------

/** Registers the two core evaluators (`metric`, `check`) into the registry. */
export function registerObjectiveEvaluators(registry: ObjectiveEvaluatorRegistry): ObjectiveEvaluatorRegistry {
  return registry
    .register('metric', { kind: 'metric', evaluate: evaluateMetricItem })
    .register('check', { kind: 'check', evaluate: evaluateCheckItem });
}
