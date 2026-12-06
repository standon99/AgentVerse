import { describe, expect, it } from 'vitest';
import { DEFAULT_PRICES, nextUtcDay, UsageMeter } from './usage-meter.js';

const T0 = Date.UTC(2026, 11, 5, 10);

describe('UsageMeter', () => {
  it('estimates cost from the price table, which is data with a checked date', () => {
    const m = new UsageMeter();
    m.record(T0, 'claude-haiku-5-5', 1, { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 });
    const s = m.snapshot(T0);
    expect(s.estimatedCostUsd).toBeCloseTo(0.1 + 0.5 + 0.01 + 0.125, 6);
    expect(s.pricesChecked).toBe(DEFAULT_PRICES.checked);
    expect(s.calls).toBe(1);
  });

  it('local and scripted models cost nothing; an unknown model makes the estimate unknown', () => {
    const m = new UsageMeter();
    m.record(T0, 'local', 3, { inputTokens: 5000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(m.snapshot(T0).estimatedCostUsd).toBe(0);
    m.record(T0, 'some-new-model', 1, { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(m.snapshot(T0).estimatedCostUsd).toBeNull();
  });

  it('counts calls in a sliding hour and tokens per UTC day', () => {
    const m = new UsageMeter();
    m.record(T0, 'local', 2, { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 });
    m.record(T0 + 30 * 60_000, 'local', 1, { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(m.callsInLastHour(T0 + 45 * 60_000)).toBe(3);
    expect(m.callsInLastHour(T0 + 61 * 60_000)).toBe(1);
    expect(m.tokensToday(T0)).toBe(220);
    expect(m.tokensToday(nextUtcDay(T0))).toBe(0);
  });

  it('round-trips its state', () => {
    const m = new UsageMeter();
    m.record(T0, 'claude-haiku-5-5', 1, { inputTokens: 900, outputTokens: 100, cacheReadTokens: 1200, cacheWriteTokens: 0 });
    const copy = new UsageMeter(DEFAULT_PRICES, JSON.parse(JSON.stringify(m.state())));
    expect(copy.snapshot(T0)).toEqual(m.snapshot(T0));
  });
});
