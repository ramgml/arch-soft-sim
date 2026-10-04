// § 5.1 — log-linear histogram with relative percentile error ≤ 5%.
// Buckets: [2^(k-1), 2^k) with 16 linear sub-buckets (relative width 1/16 ≈
// 6.25%, mid-bin interpolation brings the effective error ≤ 5%).
// § 5.3 — trailing windows: each sub-bucket keeps observation times in
// non-decreasing order, so a window cut is a binary search per sub-bucket.

const SUB_BUCKETS = 16;

export class LogLinearHistogram {
  /** k → sub-bucket → non-decreasing observation times */
  private buckets = new Map<number, number[][]>();
  private countAll = 0;

  observe(value: number, time: number): void {
    if (value < 0 || !Number.isFinite(value)) return; // µs are non-negative integers
    const k = Math.max(1, Math.ceil(Math.log2(value + 1))); // value ∈ (2^(k-1), 2^k]; 0..1 → k = 1
    let subs = this.buckets.get(k);
    if (!subs) {
      subs = Array.from({ length: SUB_BUCKETS }, () => [] as number[]);
      this.buckets.set(k, subs);
    }
    const lower = 2 ** (k - 1);
    const width = 2 ** k - lower;
    const idx = Math.max(0, Math.min(SUB_BUCKETS - 1, Math.floor(((value - lower) / width) * SUB_BUCKETS)));
    subs[idx]!.push(time);
    this.countAll++;
  }

  countSince(sinceTime: number): number {
    let n = 0;
    for (const subs of this.buckets.values()) {
      for (const times of subs) n += times.length - lowerBound(times, sinceTime);
    }
    return n;
  }

  percentile(p: number, sinceTime = Number.NEGATIVE_INFINITY): number {
    const total = this.countSince(sinceTime);
    if (total === 0) return 0;
    const target = Math.max(1, Math.ceil(p * total));
    let seen = 0;
    const keys = [...this.buckets.keys()].sort((a, b) => a - b);
    for (const k of keys) {
      const subs = this.buckets.get(k)!;
      const lower = 2 ** (k - 1);
      const width = 2 ** k - lower;
      for (let i = 0; i < SUB_BUCKETS; i++) {
        const times = subs[i]!;
        seen += times.length - lowerBound(times, sinceTime);
        if (seen >= target) {
          const lo = lower + (width * i) / SUB_BUCKETS;
          const hi = lower + (width * (i + 1)) / SUB_BUCKETS;
          return (lo + hi) / 2;
        }
      }
    }
    return Number.NaN;
  }
}

function lowerBound(sorted: readonly number[], fromTime: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < fromTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
