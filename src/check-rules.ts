/**
 * Core check rules implementation (data-model § 7):
 *   - dependency-rule
 *   - context-isolation
 *
 * These are static graph checks evaluated by the editor validator on every
 * graph change AND at run end for objectives.
 */

import type { Scenario, ValidationError } from './schema/scenario.js';

// ─── Graph helpers ──────────────────────────────────────────────────────────

interface BlockInfo {
  id: string;
  type: string;
  params: Record<string, unknown>;
  /** Blocks this block has an edge TO (outgoing adjacency) */
  outgoing: string[];
  /** Blocks that have an edge TO this block (incoming adjacency) */
  incoming: string[];
}

function buildGraph(scenario: Scenario): Map<string, BlockInfo> {
  const graph = new Map<string, BlockInfo>();
  for (const b of scenario.blocks) {
    graph.set(b.id, {
      id: b.id,
      type: b.type,
      params: b.params,
      outgoing: [],
      incoming: [],
    });
  }
  for (const edge of scenario.edges) {
    const from = graph.get(edge.from.block);
    const to = graph.get(edge.to.block);
    if (from && to) {
      from.outgoing.push(to.id);
      to.incoming.push(from.id);
    }
  }
  return graph;
}

// ─── dependency-rule (§ 7) ──────────────────────────────────────────────────

/**
 * dependency-rule: an edge may go only inward:
 *   adapter → port → domain blocks;
 *   a layer with level=L may depend only on layers with a smaller level.
 *
 * Violations: edge against the direction (domain → port, port → adapter,
 * edge to a layer with level ≥ L).
 */
export function checkDependencyRule(scenario: Scenario): ValidationError[] {
  const errors: ValidationError[] = [];
  const graph = buildGraph(scenario);

  // Map block types
  const blockType = new Map<string, string>();
  for (const b of scenario.blocks) {
    blockType.set(b.id, b.type);
  }

  // Get layer level for a block
  function layerLevel(blockId: string): number | null {
    const info = graph.get(blockId);
    if (!info || info.type !== 'layer') return null;
    return typeof info.params.level === 'number' ? info.params.level : 0;
  }

  for (let i = 0; i < scenario.edges.length; i++) {
    const edge = scenario.edges[i];
    const fromType = blockType.get(edge.from.block);
    const toType = blockType.get(edge.to.block);
    if (!fromType || !toType) continue;

    // Rule: domain blocks must not depend on port
    // A "domain block" = any block that is not adapter/port/layer/bounded-context
    const structuralTypes = new Set(['adapter', 'port', 'layer', 'bounded-context']);
    const fromIsStructural = structuralTypes.has(fromType);
    const toIsStructural = structuralTypes.has(toType);

    // adapter → port: OK
    // port → domain: OK
    // domain → port: VIOLATION
    // port → adapter: VIOLATION
    // layer checks: L can only depend on layers with smaller level

    if (toType === 'port' && !fromIsStructural) {
      // domain → port: violation
      errors.push({
        path: `edges[${i}]`,
        rule: 'dependency-rule',
        message: `domain block "${edge.from.block}" (${fromType}) must not depend on port "${edge.to.block}"`,
      });
      continue;
    }

    if (fromType === 'port' && toType === 'adapter') {
      // port → adapter: violation
      errors.push({
        path: `edges[${i}]`,
        rule: 'dependency-rule',
        message: `port "${edge.from.block}" must not depend on adapter "${edge.to.block}"`,
      });
      continue;
    }

    // Layer level check
    if (fromType === 'layer' && toType === 'layer') {
      const fromLevel = layerLevel(edge.from.block);
      const toLevel = layerLevel(edge.to.block);
      if (fromLevel !== null && toLevel !== null && fromLevel <= toLevel) {
        errors.push({
          path: `edges[${i}]`,
          rule: 'dependency-rule',
          message: `layer "${edge.from.block}" (level=${fromLevel}) may only depend on layers with smaller level, but "${edge.to.block}" has level=${toLevel}`,
        });
      }
    }
  }

  return errors;
}

// ─── context-isolation (§ 7) ────────────────────────────────────────────────

export interface ContextIsolationParams {
  maxCrossCallsPerUseCase?: number;
  minContexts?: number;
}

/**
 * context-isolation: direct edges between blocks belonging to different
 * bounded-contexts are forbidden; the only legal cross-context paths go
 * through domain-event / port.
 *
 * Params:
 *   maxCrossCallsPerUseCase (default 2) — limit of transitive context
 *     transitions per use case (a source→sink path crossing more than
 *     this many context boundaries is a violation)
 *   minContexts (default 0) — minimum number of bounded-context blocks
 */
export function checkContextIsolation(
  scenario: Scenario,
  params: ContextIsolationParams = {}
): ValidationError[] {
  const errors: ValidationError[] = [];
  const maxCrossCalls = params.maxCrossCallsPerUseCase ?? 2;
  const minContexts = params.minContexts ?? 0;

  const graph = buildGraph(scenario);

  // Assign each block to a bounded-context (by walking up the context tree)
  // A block belongs to the nearest bounded-context that contains it
  // (via direct containment edges, or by being in the same context subtree)
  const contextOf = new Map<string, string | null>();

  // First, identify all bounded-context blocks
  const contextBlocks = new Set<string>();
  for (const b of scenario.blocks) {
    if (b.type === 'bounded-context') {
      contextBlocks.add(b.id);
    }
  }

  // minContexts check
  if (contextBlocks.size < minContexts) {
    errors.push({
      path: 'blocks',
      rule: 'context-isolation-min-contexts',
      message: `graph has ${contextBlocks.size} bounded-context blocks, minimum required is ${minContexts}`,
    });
  }

  // For context-isolation, we need to determine which context each block
  // belongs to. The spec says "direct edges between blocks belonging to
  // different bounded-contexts are forbidden". We interpret this as:
  // blocks are assigned to contexts by their nearest ancestor bounded-context
  // in the graph (if any). Blocks not in any context are "free".

  // Simple approach: a block belongs to the context that directly feeds it
  // (one edge away from a bounded-context), or is the bounded-context itself.
  // For cross-context edges: if both endpoints are in different contexts and
  // neither is a domain-event or port, it's a violation.

  // Build context membership: blocks that are reachable from a bounded-context
  // through intermediate blocks (not crossing other contexts) belong to it.
  function findContextBlocks(): Map<string, string | null> {
    const membership = new Map<string, string | null>();

    // Initialize: bounded-context blocks belong to themselves
    for (const cb of contextBlocks) {
      membership.set(cb, cb);
    }

    // BFS from each context to assign membership
    // A block belongs to the first context that reaches it (closest)
    const queue: [string, string][] = []; // [blockId, contextId]
    for (const cb of contextBlocks) {
      queue.push([cb, cb]);
    }

    const visited = new Set<string>();
    while (queue.length > 0) {
      const [current, ctx] = queue.shift()!;
      const key = `${current}:${ctx}`;
      if (visited.has(key)) continue;
      visited.add(key);

      const info = graph.get(current);
      if (!info) continue;

      // If current is already assigned to a different context, skip
      if (membership.has(current) && membership.get(current) !== ctx && membership.get(current) !== null) {
        continue;
      }

      if (!membership.has(current)) {
        membership.set(current, ctx);
      }

      // Traverse edges: outgoing and incoming
      for (const neighbor of [...info.outgoing, ...info.incoming]) {
        const neighborInfo = graph.get(neighbor);
        if (!neighborInfo) continue;

        // Don't cross into another bounded-context
        if (neighborInfo.type === 'bounded-context' && neighbor !== ctx) continue;

        // Don't cross through domain-event or port (they are cross-context bridges)
        if (neighborInfo.type === 'domain-event' || neighborInfo.type === 'port') continue;

        queue.push([neighbor, ctx]);
      }
    }

    return membership;
  }

  const membership = findContextBlocks();

  // Check for direct cross-context edges (not through domain-event/port)
  for (let i = 0; i < scenario.edges.length; i++) {
    const edge = scenario.edges[i];
    const fromType = graph.get(edge.from.block)?.type;
    const toType = graph.get(edge.to.block)?.type;

    // Skip edges involving domain-event or port (they are cross-context bridges)
    if (fromType === 'domain-event' || fromType === 'port') continue;
    if (toType === 'domain-event' || toType === 'port') continue;

    const fromCtx = membership.get(edge.from.block);
    const toCtx = membership.get(edge.to.block);

    // Both must be in contexts, and contexts must differ
    if (fromCtx && toCtx && fromCtx !== toCtx) {
      errors.push({
        path: `edges[${i}]`,
        rule: 'context-isolation',
        message: `direct edge between different contexts: "${edge.from.block}" (${fromCtx}) → "${edge.to.block}" (${toCtx})`,
      });
    }
  }

  // Check maxCrossCallsPerUseCase: enumerate source→sink paths
  // and count context boundary crossings
  if (maxCrossCalls >= 0) {
    // Find source blocks (blocks with no incoming edges, or type 'source')
    const sources = scenario.blocks.filter(
      (b) => b.type === 'source' || (graph.get(b.id)?.incoming.length ?? 0) === 0
    );
    // Find sink blocks (blocks with no outgoing edges, or type 'sink')
    const sinks = new Set(
      scenario.blocks
        .filter((b) => b.type === 'sink' || (graph.get(b.id)?.outgoing.length ?? 0) === 0)
        .map((b) => b.id)
    );

    // DFS to find all source→sink paths, counting context crossings
    function dfsPaths(
      current: string,
      visited: Set<string>,
      crossings: number
    ): void {
      if (crossings > maxCrossCalls) return; // early exit

      if (sinks.has(current)) {
        if (crossings > maxCrossCalls) {
          errors.push({
            path: `path(…→${current})`,
            rule: 'context-isolation-max-cross-calls',
            message: `path crosses ${crossings} context boundaries (max: ${maxCrossCalls})`,
          });
        }
        return;
      }

      const info = graph.get(current);
      if (!info) return;

      for (const next of info.outgoing) {
        if (visited.has(next)) continue; // avoid cycles

        const nextType = graph.get(next)?.type;
        // domain-event and port don't count as crossings
        const nextCtx = membership.get(next);
        const currentCtx = membership.get(current);
        let newCrossings = crossings;
        if (
          nextType !== 'domain-event' &&
          nextType !== 'port' &&
          currentCtx &&
          nextCtx &&
          currentCtx !== nextCtx
        ) {
          newCrossings++;
        }

        visited.add(next);
        dfsPaths(next, visited, newCrossings);
        visited.delete(next);
      }
    }

    for (const source of sources) {
      const visited = new Set<string>([source.id]);
      dfsPaths(source.id, visited, 0);
    }
  }

  return errors;
}

// ─── Run check rule by id ───────────────────────────────────────────────────

/**
 * Run a check rule by id. Returns violations.
 * Supports core rules and namespaced pack rules (pack rules need custom evaluators).
 */
export function runCheckRule(
  scenario: Scenario,
  ruleId: string,
  params?: Record<string, unknown>
): ValidationError[] {
  switch (ruleId) {
    case 'dependency-rule':
      return checkDependencyRule(scenario);
    case 'context-isolation':
      return checkContextIsolation(scenario, params as ContextIsolationParams);
    default:
      // Pack rules: return empty (they are evaluated by ObjectiveEvaluatorRegistry at run end)
      return [];
  }
}