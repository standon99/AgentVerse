import { describe, expect, it } from 'vitest';
import { blocksPlan, nextRecall, resolveRecall, retryAt, updateStalledCalls } from './recall.js';

const idle = {
  cadenceAt: 600_000, soonest: 10_000, standing: true, tasks: 0, placements: 0,
  progressAt: 0, stalledCalls: 0, finished: false, retryAt: null,
};

describe('recall deadlines', () => {
  it('requires a standing instruction and all work finished for plan completion', () => {
    expect(nextRecall({ ...idle, finished: true })).toEqual({ at: 10_000, trigger: 'plan_done' });
    expect(nextRecall({ ...idle, finished: true, standing: false }).trigger).toBe('cadence');
    expect(nextRecall({ ...idle, finished: true, tasks: 1 }).trigger).toBe('cadence');
    expect(nextRecall({ ...idle, finished: true, placements: 1 }).trigger).toBe('plan_stalled');
  });

  it('schedules a stall from the latest progress only while placements are waiting alone', () => {
    const waiting = { ...idle, placements: 2, progressAt: 80_000 };
    expect(nextRecall(waiting)).toEqual({ at: 200_000, trigger: 'plan_stalled' });
    expect(nextRecall({ ...waiting, tasks: 1 }).trigger).toBe('cadence');
    expect(nextRecall({ ...waiting, standing: false }).trigger).toBe('cadence');
    expect(nextRecall({ ...waiting, soonest: 250_000 })).toEqual({ at: 250_000, trigger: 'plan_stalled' });
  });

  it('waits two, four, eight and then fifteen minutes between stalled calls', () => {
    const waiting = { ...idle, cadenceAt: 3_600_000, placements: 1 };
    let progressAt = 0;
    let stalledCalls = 0;
    for (const minutes of [2, 4, 8, 15, 15]) {
      const next = nextRecall({ ...waiting, progressAt, stalledCalls });
      expect(next).toEqual({ at: progressAt + minutes * 60_000, trigger: 'plan_stalled' });
      progressAt = next.at;
      stalledCalls = updateStalledCalls(stalledCalls, 'plan_stalled');
    }
  });

  it.each(['progress', 'instruction'] as const)('returns to two minutes after %s', (event) => {
    const stalledCalls = updateStalledCalls(2, event);
    const waiting = { ...idle, placements: 1, progressAt: 360_000, stalledCalls };
    expect(nextRecall(waiting)).toEqual({ at: 480_000, trigger: 'plan_stalled' });
  });

  it('keeps an earlier cadence deadline and schedules at most two retries', () => {
    expect([0, 1, 2].map((attempt) => retryAt(1000, attempt))).toEqual([31_000, 121_000, null]);
    expect(nextRecall({ ...idle, cadenceAt: 20_000, retryAt: 30_000 })).toEqual({ at: 20_000, trigger: 'cadence' });
    expect(nextRecall({ ...idle, retryAt: 30_000 })).toEqual({ at: 30_000, trigger: 'retry' });
  });

  it('replaces a stale recall when its reason changed before the look', () => {
    const finished = { at: 10_000, trigger: 'plan_done' } as const;
    expect(resolveRecall('cadence', finished, 10_000)).toBe('plan_done');
    expect(resolveRecall('plan_stalled', finished, 9_999)).toBeNull();
    expect(resolveRecall('instruction', finished, 9_999)).toBe('instruction');
  });

  it('gives only the regular look a patience exception', () => {
    expect(blocksPlan('cadence', 1000, 901_000)).toBe(true);
    expect(blocksPlan('cadence', 1000, 901_001)).toBe(false);
    expect(blocksPlan('instruction', 1000, 1000)).toBe(false);
    expect(blocksPlan('queued', 1000, 1000)).toBe(false);
    expect(blocksPlan('plan_stalled', 1000, 121_000)).toBe(false);
    expect(blocksPlan('retry', 1000, 901_001)).toBe(true);
    expect(blocksPlan('visible', 1000, 901_001)).toBe(true);
  });
});
