import { describe, expect, it } from 'vitest';
import { UsageMonitor } from './usage-monitor.js';

describe('UsageMonitor', () => {
  it('starts sampling only while the row is open, and stops when the row or the menu closes', () => {
    const events: string[] = [];
    const host = {
      start: () => events.push('host-start'),
      stop: () => events.push('host-stop'),
    };
    const frames = {
      start: () => events.push('frames-start'),
      stop: () => events.push('frames-stop'),
    };
    const monitor = new UsageMonitor(host, frames, () => 0);

    monitor.menuClosed();
    monitor.setRow(false);
    expect(events).toEqual([]);
    expect(monitor.sampling).toBe(false);

    monitor.setRow(true);
    expect(events).toEqual(['host-start', 'frames-start']);
    monitor.setRow(true);
    expect(events).toEqual(['host-start', 'frames-start']);

    monitor.setRow(false);
    expect(events).toEqual(['host-start', 'frames-start', 'host-stop', 'frames-stop']);

    monitor.setRow(true);
    monitor.menuClosed();
    expect(events).toEqual([
      'host-start', 'frames-start', 'host-stop', 'frames-stop',
      'host-start', 'frames-start', 'host-stop', 'frames-stop',
    ]);
    expect(monitor.sampling).toBe(false);
  });
});
