import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { WindowsGpuReader, type GpuChild } from './windows-gpu.js';

class FakeChild extends EventEmitter {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  killed = false;

  kill(): void {
    this.killed = true;
    this.emit('exit');
  }
}

const HEADER = [
  '"(PDH-CSV 4.0)"',
  '"\\\\HOST\\GPU Engine(pid_10_luid_0x1_phys_0_eng_0_engtype_3D)\\Utilization Percentage"',
  '"\\\\HOST\\GPU Engine(pid_20_luid_0x1_phys_0_eng_1_engtype_Copy)\\Utilization Percentage"',
].join(',');

function setup(platform: NodeJS.Platform) {
  const children: FakeChild[] = [];
  const readings: (number | null)[] = [];
  let deadline: (() => void) | undefined;
  const reader = new WindowsGpuReader({
    platform,
    spawn: () => {
      const child = new FakeChild();
      children.push(child);
      return child as unknown as GpuChild;
    },
    pids: () => [10, 20],
    schedule: (_ms, fn) => {
      deadline = fn;
      return () => {
        deadline = undefined;
      };
    },
  });
  return { reader, children, readings, fireDeadline: () => deadline?.() };
}

describe('WindowsGpuReader', () => {
  it('spawns one typeperf, sums this app\'s engines, and kills it on stop', () => {
    const { reader, children, readings } = setup('win32');
    reader.start((percent) => readings.push(percent));
    expect(children).toHaveLength(1);
    const child = children[0]!;
    child.stdout.emit('data', `${HEADER}\n"12/07/2026 17:00:03.000","12.5","7.5"\n`);
    expect(readings).toEqual([20]);
    reader.stop();
    expect(child.killed).toBe(true);
    expect(reader.running).toBe(false);
    child.stdout.emit('data', '"12/07/2026 17:00:06.000","90","90"\n');
    expect(readings).toEqual([20]);
  });

  it('fails once on a useless line and does not spawn again until stop', () => {
    const { reader, children, readings } = setup('win32');
    reader.start((percent) => readings.push(percent));
    children[0]!.stdout.emit('data', 'Error: No valid counters.\n');
    expect(readings).toEqual([null]);
    expect(children[0]!.killed).toBe(true);
    reader.start((percent) => readings.push(percent));
    expect(children).toHaveLength(1);
    reader.stop();
    reader.start((percent) => readings.push(percent));
    expect(children).toHaveLength(2);
  });

  it('gives up when the process exits or the deadline passes with no header, still one process', () => {
    const exited = setup('win32');
    exited.reader.start((percent) => exited.readings.push(percent));
    exited.children[0]!.emit('error', new Error('spawn typeperf ENOENT'));
    expect(exited.readings).toEqual([null]);
    expect(exited.children).toHaveLength(1);

    const quiet = setup('win32');
    quiet.reader.start((percent) => quiet.readings.push(percent));
    quiet.fireDeadline();
    expect(quiet.readings).toEqual([null]);
    expect(quiet.children[0]!.killed).toBe(true);
    expect(quiet.children).toHaveLength(1);
  });

  it('does not spawn on macOS or Linux', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const { reader, children, readings } = setup(platform);
      reader.start((percent) => readings.push(percent));
      expect(children).toHaveLength(0);
      expect(readings).toEqual([null]);
      expect(reader.running).toBe(false);
    }
  });
});
