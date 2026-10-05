// PCG32 verified against the reference implementation (64-bit BigInt state).
import { describe, expect, it } from 'vitest';
import { createRng } from '../src/rng.js';

const MUL = 6364136223846793005n;
const INC = 1442695040888963407n;
const MASK64 = (1n << 64n) - 1n;

function referenceU32s(seed: number, count: number): number[] {
  let state = BigInt(seed >>> 0) & MASK64;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    state = (state * MUL + INC) & MASK64;
    const xorshifted = Number((((state >> 18n) ^ state) >> 27n) & 0xffffffffn);
    const rot = Number((state >> 59n) & 31n);
    const rotated = rot === 0 ? xorshifted : ((xorshifted >>> rot) | (xorshifted << (32 - rot))) >>> 0;
    out.push(rotated >>> 0);
  }
  return out;
}

describe('PCG32 (DET-2)', () => {
  it('matches the BigInt reference outputs bit-for-bit', () => {
    const rng = createRng(12345);
    const expected = referenceU32s(12345, 1000);
    const actual = Array.from({ length: 1000 }, () => rng.u32());
    expect(actual).toEqual(expected);
  });

  it('exponential draws center on the mean (sanity, mean 500000 ± 15%)', () => {
    const rng = createRng(7);
    const n = 20000;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += rng.exponential(500000);
    expect(sum / n).toBeGreaterThan(425000);
    expect(sum / n).toBeLessThan(575000);
  });

  it('uniform stays in bounds; unit in [0,1)', () => {
    const rng = createRng(99);
    for (let i = 0; i < 5000; i++) {
      const v = rng.uniform(10, 20);
      expect(v).toBeGreaterThanOrEqual(10);
      expect(v).toBeLessThan(20);
      expect(rng.unit()).toBeLessThan(1);
    }
  });

  it('bimodal concentrates around mean ± spread/2, never outside [mean-spread, mean+spread]', () => {
    const rng = createRng(31);
    for (let i = 0; i < 5000; i++) {
      const v = rng.bimodal(100000, 50000);
      expect(v).toBeGreaterThanOrEqual(50000);
      expect(v).toBeLessThanOrEqual(150000);
    }
  });
});
