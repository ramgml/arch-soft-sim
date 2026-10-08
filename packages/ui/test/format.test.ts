// Virtual-time formatter (engine § 2 VT-1: integer µs) — the unit picker
// (µs/ms/s), localized unit labels (en µs/ms/s, ru мкс/мс/с) and the input
// parser that accepts BOTH formats. DoD:
//   1) values ≥ 1000 µs never render as µs — they format as ms/s;
//   2) one formatter ⇒ the faults list ("5 s") and the inspector agree
//      on the same value;
//   4) inputs accept both formats: a bare number is µs, a suffixed value
//      is a duration.
import { describe, expect, it } from 'vitest';
import {
  fmtDuration,
  fmtMetricValue,
  isTimeLabel,
  isTimeMetric,
  parseDuration,
  pickUnit,
  toUnit,
  unitLabel,
} from '../src/format';

describe('pickUnit — the µs/ms/s choice (DoD 1)', () => {
  it('values >= 1000 µs never pick µs', () => {
    expect(pickUnit(1000)).toBe('ms');
    expect(pickUnit(999_999)).toBe('ms');
    expect(pickUnit(1_000_000)).toBe('s');
    expect(pickUnit(60_000_000)).toBe('s');
  });

  it('values < 1000 µs stay µs (the only readable unit there)', () => {
    expect(pickUnit(0)).toBe('µs');
    expect(pickUnit(500)).toBe('µs');
    expect(pickUnit(999)).toBe('µs');
  });

  it('magnitude decides — negatives included', () => {
    expect(pickUnit(-1500)).toBe('ms');
    expect(pickUnit(-2_000_000)).toBe('s');
  });
});

describe('fmtDuration — display with auto unit', () => {
  it('formats the reproduced values readably', () => {
    // the live repro: "latency_p95 at most 600000µs" and "Breaker window, µs 60000000"
    expect(fmtDuration(600_000, 'en')).toBe('600 ms');
    expect(fmtDuration(60_000_000, 'en')).toBe('60 s');
  });

  it('matches the faults-list style on the same screen (DoD 2)', () => {
    expect(fmtDuration(5_000_000, 'en')).toBe('5 s'); // "5 s", not "5000 ms"
    expect(fmtDuration(1_500_000, 'en')).toBe('1.5 s');
    expect(fmtDuration(1500, 'en')).toBe('1.5 ms');
  });

  it('keeps sub-millisecond values in µs and trims fractions to 2 decimals', () => {
    expect(fmtDuration(500, 'en')).toBe('500 µs');
    expect(fmtDuration(0, 'en')).toBe('0 µs');
    expect(fmtDuration(1_234_567, 'en')).toBe('1.23 s');
    expect(fmtDuration(1_000_500, 'en')).toBe('1 s'); // 1.0005 → trimmed to 1
  });

  it('renders missing values as the em dash (like fmtNum)', () => {
    expect(fmtDuration(undefined, 'en')).toBe('—');
    expect(fmtDuration(Number.NaN, 'en')).toBe('—');
  });

  it('localizes the unit label (en µs/ms/s, ru мкс/мс/с)', () => {
    expect(fmtDuration(60_000_000, 'ru')).toBe('60 с');
    expect(fmtDuration(600_000, 'ru')).toBe('600 мс');
    expect(fmtDuration(500, 'ru')).toBe('500 мкс');
    expect(unitLabel('s', 'en')).toBe('s');
    expect(unitLabel('s', 'ru')).toBe('с');
    expect(unitLabel('µs', 'en')).toBe('µs');
    expect(unitLabel('µs', 'ru')).toBe('мкс');
    expect(unitLabel('ms', 'en')).toBe('ms');
    expect(unitLabel('ms', 'ru')).toBe('мс');
  });
});

describe('fmtDuration — forced unit (выбор единицы)', () => {
  it('renders in the requested unit regardless of magnitude', () => {
    expect(fmtDuration(60_000_000, 'en', 'ms')).toBe('60000 ms');
    expect(fmtDuration(60_000_000, 'en', 'µs')).toBe('60000000 µs');
    expect(fmtDuration(1500, 'en', 's')).toBe('0 s'); // 0.0015 → 2 decimals
    expect(fmtDuration(1_500_000, 'ru', 'ms')).toBe('1500 мс');
  });
});

describe('toUnit', () => {
  it('converts µs into the display unit', () => {
    expect(toUnit(1_500, 'ms')).toBe(1.5);
    expect(toUnit(1_500_000, 's')).toBe(1.5);
    expect(toUnit(1_500, 'µs')).toBe(1500);
  });
});

describe('parseDuration — both input formats (DoD 4)', () => {
  it('reads a bare number as µs', () => {
    expect(parseDuration('60000000')).toBe(60_000_000);
    expect(parseDuration('500000')).toBe(500_000);
    expect(parseDuration(' 42 ')).toBe(42);
  });

  it('reads suffixed durations in en and ru unit labels', () => {
    expect(parseDuration('60 s')).toBe(60_000_000);
    expect(parseDuration('60000 ms')).toBe(60_000_000);
    expect(parseDuration('500 µs')).toBe(500);
    expect(parseDuration('60 с')).toBe(60_000_000); // ru секунда
    expect(parseDuration('60000 мс')).toBe(60_000_000);
    expect(parseDuration('500 мкс')).toBe(500);
  });

  it('is case-insensitive and space/comma tolerant', () => {
    expect(parseDuration('60 S')).toBe(60_000_000);
    expect(parseDuration('60MS')).toBe(60_000); // 60 ms
    expect(parseDuration('1,5 s')).toBe(1_500_000);
    expect(parseDuration('2 sec')).toBe(2_000_000);
    expect(parseDuration('2 s.')).toBe(2_000_000);
    expect(parseDuration('-20 ms')).toBe(-20_000);
  });

  it('rejects unparseable input instead of guessing', () => {
    expect(parseDuration('')).toBeUndefined();
    expect(parseDuration('abc')).toBeUndefined();
    expect(parseDuration('5 x')).toBeUndefined();
    expect(parseDuration('1.2.3 ms')).toBeUndefined();
  });

  it('round-trips what the formatter prints', () => {
    for (const us of [0, 500, 1000, 1500, 600_000, 5_000_000, 60_000_000]) {
      for (const locale of ['en', 'ru'] as const) {
        expect(parseDuration(fmtDuration(us, locale))).toBe(us);
      }
    }
  });
});

describe('metric values (engine § 5.2)', () => {
  it('knows which core metrics are virtual-time durations', () => {
    expect(isTimeMetric('latency_p50')).toBe(true);
    expect(isTimeMetric('latency_p95')).toBe(true);
    expect(isTimeMetric('latency_p99')).toBe(true);
    expect(isTimeMetric('event_loop_lag')).toBe(true);
    expect(isTimeMetric('staleness')).toBe(true);
    expect(isTimeMetric('throughput')).toBe(false);
    expect(isTimeMetric('completed_tasks')).toBe(false);
    expect(isTimeMetric(undefined)).toBe(false);
  });

  it('formats time metrics as durations, everything else like fmtNum', () => {
    expect(fmtMetricValue('latency_p95', 600_000, 'en')).toBe('600 ms');
    expect(fmtMetricValue('latency_p95', 600_000, 'ru')).toBe('600 мс');
    expect(fmtMetricValue('completed_tasks', 5, 'en')).toBe('5');
    expect(fmtMetricValue('error_rate', 0.05, 'en')).toBe('0.05');
    expect(fmtMetricValue(undefined, 7, 'en')).toBe('7');
    expect(fmtMetricValue('latency_p95', undefined, 'en')).toBe('—');
    expect(fmtMetricValue('completed_tasks', undefined, 'en')).toBe('—');
  });
});

describe('isTimeLabel — authored µs markers', () => {
  it('detects µs/мкс in level labels and catalog docs', () => {
    expect(isTimeLabel('Breaker window, µs')).toBe(true);
    expect(isTimeLabel('TTL, мкс')).toBe(true);
    expect(isTimeLabel('Fault moment, microseconds')).toBe(true);
    expect(isTimeLabel('Момент отказа, микросекунды')).toBe(true);
    expect(isTimeLabel('Trailing error-rate window, µs', 'Скользящее окно, мкс')).toBe(true);
    expect(isTimeLabel(undefined, 'missLatency, µs')).toBe(true);
  });

  it('leaves non-time labels alone', () => {
    expect(isTimeLabel('Arrival rate, tasks/s')).toBe(false);
    expect(isTimeLabel('Bulkhead workers')).toBe(false);
    expect(isTimeLabel('throughput')).toBe(false);
    expect(isTimeLabel(undefined)).toBe(false);
    expect(isTimeLabel()).toBe(false);
  });
});
