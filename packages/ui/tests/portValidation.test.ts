/**
 * Port validation tests — data-model § 4 conventions.
 *
 * Tests that invalid connections are rejected at the UI level.
 */

import { describe, it, expect } from 'vitest';
import { isValidConnection, validatePortArity } from '../src/utils/portValidation';
import type { CanvasBlock, CanvasEdge, BlockCatalogEntry } from '../src/types';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeBlock(id: string, type: string): CanvasBlock {
  return { id, type, label: type, x: 0, y: 0, params: {} };
}

function makeEdge(
  id: string,
  fromBlock: string,
  fromPort: CanvasEdge['fromPort'],
  toBlock: string,
  toPort: CanvasEdge['toPort']
): CanvasEdge {
  return { id, fromBlock, fromPort, toBlock, toPort, delay: 0 };
}

const sourceCatalog: BlockCatalogEntry = {
  id: 'source',
  category: 'concurrency',
  ports: ['out'],
  params: {},
};

const sinkCatalog: BlockCatalogEntry = {
  id: 'sink',
  category: 'concurrency',
  ports: ['in'],
  params: {},
};

const workerPoolCatalog: BlockCatalogEntry = {
  id: 'worker-pool',
  category: 'concurrency',
  ports: ['in', 'out', 'fail'],
  params: {},
};

const loadBalancerCatalog: BlockCatalogEntry = {
  id: 'load-balancer',
  category: 'system',
  ports: ['in', 'out'],
  params: {},
};

const cacheCatalog: BlockCatalogEntry = {
  id: 'cache',
  category: 'system',
  ports: ['in', 'out', 'miss'],
  params: {},
};

const timeoutRetryCatalog: BlockCatalogEntry = {
  id: 'timeout-retry',
  category: 'queues',
  ports: ['in', 'out', 'dlq'],
  params: {},
};

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('Port validation — isValidConnection', () => {
  it('allows valid source → sink connection', () => {
    const src = makeBlock('src', 'source');
    const out = makeBlock('out', 'sink');
    const result = isValidConnection(src, 'out', out, 'in', sourceCatalog, sinkCatalog, []);
    expect(result.valid).toBe(true);
  });

  it('rejects connection with target port != "in"', () => {
    const src = makeBlock('src', 'source');
    const out = makeBlock('out', 'sink');
    const result = isValidConnection(src, 'out', out, 'out', sourceCatalog, sinkCatalog, []);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('Target port must be "in"');
  });

  it('rejects connection from "in" port as source', () => {
    const wp = makeBlock('wp', 'worker-pool');
    const out = makeBlock('out', 'sink');
    const result = isValidConnection(wp, 'in', out, 'in', workerPoolCatalog, sinkCatalog, []);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('cannot be a source');
  });

  it('rejects connection when source block does not declare port', () => {
    const src = makeBlock('src', 'source');
    const out = makeBlock('out', 'sink');
    // source has no 'fail' port
    const result = isValidConnection(src, 'fail', out, 'in', sourceCatalog, sinkCatalog, []);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('does not declare port');
  });

  it('rejects connection when target block does not declare "in" port', () => {
    const src = makeBlock('src', 'source');
    const boundedCtx = makeBlock('bc', 'bounded-context');
    // bounded-context has no 'in' port
    const boundedCtxCatalog: BlockCatalogEntry = {
      id: 'bounded-context',
      category: 'ddd',
      ports: [],
      params: {},
    };
    const result = isValidConnection(src, 'out', boundedCtx, 'in', sourceCatalog, boundedCtxCatalog, []);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('does not declare port "in"');
  });

  it('rejects self-connection', () => {
    const src = makeBlock('src', 'source');
    const result = isValidConnection(src, 'out', src, 'in', sourceCatalog, sourceCatalog, []);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('Cannot connect a block to itself');
  });

  it('rejects duplicate edge', () => {
    const src = makeBlock('src', 'source');
    const out = makeBlock('out', 'sink');
    const edges = [makeEdge('e1', 'src', 'out', 'out', 'in')];
    const result = isValidConnection(src, 'out', out, 'in', sourceCatalog, sinkCatalog, edges);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('already exists');
  });

  it('rejects second outgoing edge on "out" for non-load-balancer', () => {
    const src = makeBlock('src', 'source');
    const out1 = makeBlock('out1', 'sink');
    const out2 = makeBlock('out2', 'sink');
    const edges = [makeEdge('e1', 'src', 'out', 'out1', 'in')];
    const result = isValidConnection(src, 'out', out2, 'in', sourceCatalog, sinkCatalog, edges);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('already has an outgoing edge');
  });

  it('allows multiple outgoing edges on "out" for load-balancer', () => {
    const lb = makeBlock('lb', 'load-balancer');
    const s1 = makeBlock('s1', 'sink');
    const s2 = makeBlock('s2', 'sink');
    const edges = [makeEdge('e1', 'lb', 'out', 's1', 'in')];
    const result = isValidConnection(lb, 'out', s2, 'in', loadBalancerCatalog, sinkCatalog, edges);
    expect(result.valid).toBe(true);
  });

  it('rejects second outgoing edge on "fail"', () => {
    const wp = makeBlock('wp', 'worker-pool');
    const s1 = makeBlock('s1', 'sink');
    const s2 = makeBlock('s2', 'sink');
    const edges = [makeEdge('e1', 'wp', 'fail', 's1', 'in')];
    const result = isValidConnection(wp, 'fail', s2, 'in', workerPoolCatalog, sinkCatalog, edges);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('already has an outgoing edge');
  });

  it('rejects second outgoing edge on "miss"', () => {
    const cache = makeBlock('cache', 'cache');
    const s1 = makeBlock('s1', 'sink');
    const s2 = makeBlock('s2', 'sink');
    const edges = [makeEdge('e1', 'cache', 'miss', 's1', 'in')];
    const result = isValidConnection(cache, 'miss', s2, 'in', cacheCatalog, sinkCatalog, edges);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('already has an outgoing edge');
  });

  it('rejects second outgoing edge on "dlq"', () => {
    const tr = makeBlock('tr', 'timeout-retry');
    const s1 = makeBlock('s1', 'sink');
    const s2 = makeBlock('s2', 'sink');
    const edges = [makeEdge('e1', 'tr', 'dlq', 's1', 'in')];
    const result = isValidConnection(tr, 'dlq', s2, 'in', timeoutRetryCatalog, sinkCatalog, edges);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('already has an outgoing edge');
  });

  it('allows first outgoing edge on "fail"', () => {
    const wp = makeBlock('wp', 'worker-pool');
    const s1 = makeBlock('s1', 'sink');
    const result = isValidConnection(wp, 'fail', s1, 'in', workerPoolCatalog, sinkCatalog, []);
    expect(result.valid).toBe(true);
  });

  it('allows first outgoing edge on "miss"', () => {
    const cache = makeBlock('cache', 'cache');
    const s1 = makeBlock('s1', 'sink');
    const result = isValidConnection(cache, 'miss', s1, 'in', cacheCatalog, sinkCatalog, []);
    expect(result.valid).toBe(true);
  });

  it('allows first outgoing edge on "dlq"', () => {
    const tr = makeBlock('tr', 'timeout-retry');
    const s1 = makeBlock('s1', 'sink');
    const result = isValidConnection(tr, 'dlq', s1, 'in', timeoutRetryCatalog, sinkCatalog, []);
    expect(result.valid).toBe(true);
  });
});

describe('Port validation — validatePortArity', () => {
  it('warns when non-load-balancer block has no outgoing edge on "out"', () => {
    const src = makeBlock('src', 'source');
    const issues = validatePortArity(src, sourceCatalog, []);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]).toContain('should have 1 outgoing edge');
  });

  it('warns when load-balancer has only 1 outgoing edge', () => {
    const lb = makeBlock('lb', 'load-balancer');
    const edges = [makeEdge('e1', 'lb', 'out', 's1', 'in')];
    const issues = validatePortArity(lb, loadBalancerCatalog, edges);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]).toContain('requires ≥2');
  });

  it('passes when load-balancer has ≥2 outgoing edges', () => {
    const lb = makeBlock('lb', 'load-balancer');
    const edges = [
      makeEdge('e1', 'lb', 'out', 's1', 'in'),
      makeEdge('e2', 'lb', 'out', 's2', 'in'),
    ];
    const issues = validatePortArity(lb, loadBalancerCatalog, edges);
    expect(issues.length).toBe(0);
  });

  it('passes when source has 1 outgoing edge', () => {
    const src = makeBlock('src', 'source');
    const edges = [makeEdge('e1', 'src', 'out', 'sink', 'in')];
    const issues = validatePortArity(src, sourceCatalog, edges);
    expect(issues.length).toBe(0);
  });
});