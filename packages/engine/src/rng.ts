// DET-2 — the single randomness source of a run: one PCG32 per run, seeded by
// `seed`. Derived draws in fixed order and fixed formulas; the order of draws
// MUST equal the order of handler execution.
// PCG32 XSH-RR (O'Neill): 64-bit state as four 16-bit limbs; the transition is
// the exact schoolbook 64×64 multiply-add mod 2⁶⁴ (products ≤ 2³² fit a double).

const MUL = [0x7f2d, 0x4c95, 0xf42d, 0x5851]; // 6364136223846793005 = 0x5851F42D4C957F2D, LE limbs
const INC = [0x814f, 0xf767, 0x7b7e, 0x1405]; // PCG default increment 1442695040888963407 (odd)

export interface Rng {
  /** raw 32-bit draw */
  u32(): number;
  /** uniform in [0, 1) = u32() / 2³² */
  unit(): number;
  uniform(a: number, b: number): number;
  exponential(mean: number): number;
  bimodal(mean: number, spread: number): number;
}

export function createRng(seed: number): Rng {
  const s = [seed & 0xffff, (seed >>> 16) & 0xffff, 0, 0];

  function step(): void {
    // acc = state * MUL (mod 2⁶⁴)
    const acc = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const t = acc[i + j]! + s[i]! * MUL[j]!;
        acc[i + j] = t & 0xffff;
        acc[i + j + 1]! += t >>> 16;
      }
    }
    for (let i = 0; i < 7; i++) {
      acc[i + 1]! += acc[i]! >>> 16;
      acc[i] = acc[i]! & 0xffff;
    }
    // + INC (mod 2⁶⁴)
    let carry = 0;
    for (let i = 0; i < 4; i++) {
      const t = acc[i]! + INC[i]! + carry;
      s[i] = t & 0xffff;
      carry = t >>> 16;
    }
  }

  function u32(): number {
    step();
    const sLo = s[0]! | (s[1]! << 16);
    const sHi = s[2]! | (s[3]! << 16);
    // xorshifted = ((state >> 18) ^ state) >> 27 over the 64-bit state
    const shiftedLo = (sLo >>> 18) | ((sHi & 0x3ffff) << 14);
    const shiftedHi = sHi >>> 18;
    const xoredLo = shiftedLo ^ sLo;
    const xoredHi = shiftedHi ^ sHi;
    const xorshifted = ((xoredLo >>> 27) | (xoredHi << 5)) >>> 0;
    const rot = sHi >>> 27;
    return rot === 0 ? xorshifted : ((xorshifted >>> rot) | (xorshifted << (32 - rot))) >>> 0;
  }

  const uniformHalf = (a: number, b: number): number => a + (b - a) * (u32() / 2 ** 32);

  return {
    u32,
    unit(): number {
      return u32() / 2 ** 32;
    },
    uniform(a: number, b: number): number {
      return a + (b - a) * (u32() / 2 ** 32);
    },
    exponential(mean: number): number {
      return -Math.log(1 - u32() / 2 ** 32) * mean;
    },
    bimodal(mean: number, spread: number): number {
      // uniform(mean − spread, mean) with probability 0.5, else uniform(mean, mean + spread)
      return (u32() & 1) === 0 ? uniformHalf(mean - spread, mean) : uniformHalf(mean, mean + spread);
    },
  };
}
