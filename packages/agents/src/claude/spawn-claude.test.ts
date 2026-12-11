import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { trackClaudeProcess } from './spawn-claude.js';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));

it('registers a Claude child PID only until the process exits', () => {
  const stderr = Object.assign(new EventEmitter(), { setEncoding: vi.fn() });
  const child = Object.assign(new EventEmitter(), { pid: 123, stderr });
  vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
  const output = vi.fn();
  const pids = new Set<number>();
  const signal = new AbortController().signal;
  const start = trackClaudeProcess(pids, output);
  expect(start({ command: 'claude', args: [], env: {}, signal })).toBe(child);
  expect(pids).toEqual(new Set([123]));
  stderr.emit('data', 'diagnostics');
  expect(output).toHaveBeenCalledWith('diagnostics');
  child.emit('exit', 0);
  expect(pids.size).toBe(0);
});
