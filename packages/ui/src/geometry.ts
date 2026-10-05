// Canvas geometry — contract-exact block rect and port centers (scene coords == CSS px).
import type { PortId } from '@praxis/schema';

export const BLOCK_W = 120;
export const BLOCK_H = 48;

export interface Pt {
  x: number;
  y: number;
}

export function portPos(b: { x: number; y: number }, port: PortId): Pt {
  switch (port) {
    case 'in':
      return { x: b.x, y: b.y + 24 };
    case 'out':
      return { x: b.x + BLOCK_W, y: b.y + 24 };
    case 'fail':
      return { x: b.x + 60, y: b.y + BLOCK_H };
    case 'miss':
      return { x: b.x + 60, y: b.y };
    case 'dlq':
      return { x: b.x + 40, y: b.y };
  }
}

export function blockCenter(b: { x: number; y: number }): Pt {
  return { x: b.x + BLOCK_W / 2, y: b.y + 24 };
}

// ---- hit testing (contract: ports 12 px hit radius; edges within 8 px) -----

export const PORT_HIT_R = 12;
export const EDGE_HIT_D = 8;

export interface BlockLike {
  id: string;
  x: number;
  y: number;
  type: string;
}

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Nearest declared port within the 12 px hit radius. */
export function portHit(
  blocks: readonly BlockLike[],
  p: Pt,
  portsOf: (type: string) => readonly PortId[],
): { blockId: string; port: PortId } | null {
  let best: { blockId: string; port: PortId; d: number } | null = null;
  for (const b of blocks) {
    for (const port of portsOf(b.type)) {
      const c = portPos(b, port);
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d <= PORT_HIT_R && (best === null || d < best.d)) best = { blockId: b.id, port, d };
    }
  }
  return best ? { blockId: best.blockId, port: best.port } : null;
}

/** Nearest edge whose segment lies within 8 px of the point. */
export function edgeHit(
  edges: readonly { id: string; from: { block: string; port: PortId }; to: { block: string; port: PortId } }[],
  blocksById: Map<string, { x: number; y: number }>,
  p: Pt,
): string | null {
  let best: { id: string; d: number } | null = null;
  for (const e of edges) {
    const a = blocksById.get(e.from.block);
    const b = blocksById.get(e.to.block);
    if (!a || !b) continue;
    const d = distToSegment(p, portPos(a, e.from.port), portPos(b, e.to.port));
    if (d <= EDGE_HIT_D && (best === null || d < best.d)) best = { id: e.id, d };
  }
  return best ? best.id : null;
}

/** Topmost block body containing the point (scenario order = z order). */
export function blockHit(blocks: readonly { id: string; x: number; y: number }[], p: Pt): string | null {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (p.x >= b.x && p.x <= b.x + BLOCK_W && p.y >= b.y && p.y <= b.y + BLOCK_H) return b.id;
  }
  return null;
}
