import { claudeModelIds } from '@agentverse/protocol';
import { addUsage, NO_USAGE, totalTokens, type TokenUsage } from '../plan.js';

/** US dollars per million tokens. */
export interface ModelPrice {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  /** 5-minute cache writes, the only kind the director makes. */
  readonly cacheWrite: number;
}

export interface PriceTable {
  /** When these prices were last checked against the provider's list prices. */
  readonly checked: string;
  readonly source: string;
  readonly prices: Readonly<Record<string, ModelPrice>>;
}

/**
 * List prices as data. Haiku 5.5's are for prompts of 100K tokens or fewer (the director's are
 * about 2K). Cache reads cost 0.1x input and 5-minute cache writes 1.25x input. Re-check before
 * relying on the estimate; local and scripted models cost nothing in tokens.
 */
export const DEFAULT_PRICES: PriceTable = {
  checked: '2026-12-05',
  source: 'Anthropic model reference bundled with the claude-api skill (Claude Haiku 5.5: $0.10 in / $0.50 out per MTok)',
  prices: {
    [claudeModelIds.haiku]: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    local: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    scripted: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
};

export interface UsageSnapshot {
  readonly calls: number;
  readonly usage: TokenUsage;
  /** Null when a model without a known price was used. */
  readonly estimatedCostUsd: number | null;
  readonly pricesChecked: string;
  /** Tokens spent on the current UTC day, against the daily budget. */
  readonly today: { readonly day: string; readonly tokens: number };
}

export interface MeterState {
  readonly calls: number;
  readonly usage: TokenUsage;
  readonly costUsd: number;
  readonly unpriced: boolean;
  readonly day: string;
  readonly dayTokens: number;
  /** Times of calls within the last hour, for the hourly limit. */
  readonly recentCalls: readonly number[];
}

const HOUR_MS = 3_600_000;

/** Running totals of calls, tokens and estimated cost, plus the windows the limits look at. */
export class UsageMeter {
  private readonly prices: PriceTable;
  private calls = 0;
  private usage: TokenUsage = NO_USAGE;
  private costUsd = 0;
  private unpriced = false;
  private day = '';
  private dayTokens = 0;
  private recentCalls: number[] = [];

  constructor(prices: PriceTable = DEFAULT_PRICES, state?: MeterState) {
    this.prices = prices;
    if (state !== undefined) {
      this.calls = state.calls;
      this.usage = state.usage;
      this.costUsd = state.costUsd;
      this.unpriced = state.unpriced;
      this.day = state.day;
      this.dayTokens = state.dayTokens;
      this.recentCalls = [...state.recentCalls];
    }
  }

  record(now: number, priceKey: string, calls: number, usage: TokenUsage): void {
    this.rollDay(now);
    this.calls += calls;
    for (let i = 0; i < calls; i++) this.recentCalls.push(now);
    this.usage = addUsage(this.usage, usage);
    this.dayTokens += totalTokens(usage);
    const price = this.prices.prices[priceKey];
    if (price === undefined) {
      if (totalTokens(usage) > 0) this.unpriced = true;
      return;
    }
    this.costUsd +=
      (usage.inputTokens * price.input + usage.outputTokens * price.output + usage.cacheReadTokens * price.cacheRead + usage.cacheWriteTokens * price.cacheWrite) / 1_000_000;
  }

  callsInLastHour(now: number): number {
    this.recentCalls = this.recentCalls.filter((t) => t > now - HOUR_MS);
    return this.recentCalls.length;
  }

  /** When the oldest call in the hourly window leaves it. */
  hourlyWindowFreesAt(now: number): number {
    this.callsInLastHour(now);
    return (this.recentCalls[0] ?? now) + HOUR_MS;
  }

  tokensToday(now: number): number {
    this.rollDay(now);
    return this.dayTokens;
  }

  snapshot(now: number): UsageSnapshot {
    this.rollDay(now);
    return {
      calls: this.calls,
      usage: this.usage,
      estimatedCostUsd: this.unpriced ? null : this.costUsd,
      pricesChecked: this.prices.checked,
      today: { day: this.day, tokens: this.dayTokens },
    };
  }

  state(): MeterState {
    return { calls: this.calls, usage: this.usage, costUsd: this.costUsd, unpriced: this.unpriced, day: this.day, dayTokens: this.dayTokens, recentCalls: [...this.recentCalls] };
  }

  private rollDay(now: number): void {
    const day = utcDay(now);
    if (day !== this.day) {
      this.day = day;
      this.dayTokens = 0;
    }
  }
}

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Start of the next UTC day, when the daily token budget resets. */
export function nextUtcDay(ms: number): number {
  return (Math.floor(ms / 86_400_000) + 1) * 86_400_000;
}
