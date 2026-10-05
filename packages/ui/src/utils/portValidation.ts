/**
 * Port validation logic — data-model § 4 conventions.
 *
 * Rules:
 * - `in` — task ingress; accepts any number of incoming edges.
 * - `out` — successful egress. For every block except `load-balancer`: exactly one outgoing edge.
 *   For `load-balancer`: ≥ 2 edges, fan-out on N edges.
 * - `fail` — error path; 0..1 outgoing edge.
 * - `miss` — cache miss path (cache only); 0..1 outgoing edge.
 * - `dlq` — dead-letter path (timeout-retry only); 0..1 outgoing edge.
 * - An edge connects a source port to a target `in` port.
 */

import type { Port, CanvasBlock, CanvasEdge, BlockCatalogEntry } from '../types';

// Port types that can be sources (outgoing)
export const SOURCE_PORTS: readonly Port[] = ['out', 'fail', 'miss', 'dlq'] as const;

// Port types that can be targets (incoming)
export const TARGET_PORTS: readonly Port[] = ['in'] as const;

/**
 * Check if a connection is valid according to port conventions.
 */
export function isValidConnection(
  fromBlock: CanvasBlock,
  fromPort: Port,
  toBlock: CanvasBlock,
  toPort: Port,
  fromCatalog: BlockCatalogEntry | undefined,
  toCatalog: BlockCatalogEntry | undefined,
  existingEdges: CanvasEdge[]
): { valid: boolean; reason?: string } {
  // Rule: cannot connect to self (check first)
  if (fromBlock.id === toBlock.id) {
    return { valid: false, reason: 'Cannot connect a block to itself' };
  }

  // Rule: target port must be 'in'
  if (toPort !== 'in') {
    return { valid: false, reason: 'Target port must be "in"' };
  }

  // Rule: source port must be out/fail/miss/dlq
  if (!SOURCE_PORTS.includes(fromPort)) {
    return { valid: false, reason: `Source port "${fromPort}" cannot be a source` };
  }

  // Rule: source block must declare the source port
  if (fromCatalog && !fromCatalog.ports.includes(fromPort)) {
    return { valid: false, reason: `Block "${fromBlock.type}" does not declare port "${fromPort}"` };
  }

  // Rule: target block must declare 'in' port
  if (toCatalog && !toCatalog.ports.includes('in')) {
    return { valid: false, reason: `Block "${toBlock.type}" does not declare port "in"` };
  }

  // Check for duplicate edge (before arity check)
  const duplicate = existingEdges.find(
    (e) =>
      e.fromBlock === fromBlock.id &&
      e.fromPort === fromPort &&
      e.toBlock === toBlock.id &&
      e.toPort === toPort
  );
  if (duplicate) {
    return { valid: false, reason: 'This connection already exists' };
  }

  // Check arity for source port
  const outEdgesFromPort = existingEdges.filter(
    (e) => e.fromBlock === fromBlock.id && e.fromPort === fromPort
  );

  if (fromPort === 'out') {
    if (fromBlock.type === 'load-balancer') {
      // Load-balancer: will need ≥2 edges, but can add more
      // No upper limit enforced here
    } else {
      // Other blocks: exactly 1 outgoing edge on 'out'
      if (outEdgesFromPort.length >= 1) {
        return { valid: false, reason: `Block "${fromBlock.type}" already has an outgoing edge on "out"` };
      }
    }
  }

  if (fromPort === 'fail' || fromPort === 'miss' || fromPort === 'dlq') {
    if (outEdgesFromPort.length >= 1) {
      return { valid: false, reason: `Port "${fromPort}" already has an outgoing edge` };
    }
  }

  return { valid: true };
}

/**
 * Get available ports for a block type.
 */
export function getAvailablePorts(catalog: BlockCatalogEntry | undefined): {
  sources: Port[];
  targets: Port[];
} {
  if (!catalog) {
    return { sources: ['out', 'fail', 'miss', 'dlq'], targets: ['in'] };
  }

  return {
    sources: catalog.ports.filter((p) => SOURCE_PORTS.includes(p)),
    targets: catalog.ports.filter((p) => TARGET_PORTS.includes(p)),
  };
}

/**
 * Check if a block can accept more incoming edges.
 * 'in' port has no limit.
 */
export function canAcceptIncoming(block: CanvasBlock, catalog: BlockCatalogEntry | undefined): boolean {
  if (!catalog) return true;
  return catalog.ports.includes('in');
}

/**
 * Check if a block can have more outgoing edges on a specific port.
 */
export function canHaveOutgoing(
  block: CanvasBlock,
  port: Port,
  catalog: BlockCatalogEntry | undefined,
  existingEdges: CanvasEdge[]
): boolean {
  if (!catalog) return true;
  if (!catalog.ports.includes(port)) return false;

  const outEdges = existingEdges.filter(
    (e) => e.fromBlock === block.id && e.fromPort === port
  );

  if (port === 'out') {
    if (block.type === 'load-balancer') return true; // No upper limit
    return outEdges.length < 1;
  }

  if (port === 'fail' || port === 'miss' || port === 'dlq') {
    return outEdges.length < 1;
  }

  return false;
}

/**
 * Validate port arity for a block after edges are updated.
 * Returns validation issues.
 */
export function validatePortArity(
  block: CanvasBlock,
  catalog: BlockCatalogEntry | undefined,
  edges: CanvasEdge[]
): string[] {
  if (!catalog) return [];

  const issues: string[] = [];

  for (const port of catalog.ports) {
    if (port === 'in') continue; // No limit on incoming

    const outEdges = edges.filter(
      (e) => e.fromBlock === block.id && e.fromPort === port
    );
    const count = outEdges.length;

    if (port === 'out') {
      if (block.type === 'load-balancer') {
        if (count > 0 && count < 2) {
          issues.push(`Load-balancer requires ≥2 outgoing edges on "out", got ${count}`);
        }
      } else {
        if (count === 0) {
          issues.push(`Block "${block.type}" should have 1 outgoing edge on "out"`);
        }
      }
    }

    if (port === 'fail' || port === 'miss' || port === 'dlq') {
      // 0..1 is fine, no issue
    }
  }

  return issues;
}