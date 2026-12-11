import { spawn } from 'node:child_process';
import type { Options } from '@anthropic-ai/claude-agent-sdk';

/** Records the SDK's child PID from launch through exit for the host sampler. */
export function trackClaudeProcess(pids: Set<number>, stderr: (data: string) => void): NonNullable<Options['spawnClaudeCodeProcess']> {
  return ({ command, args, cwd, env, signal }) => {
    const child = spawn(command, args, { cwd, env, signal, windowsHide: true });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', stderr);
    const pid = child.pid;
    if (pid !== undefined) {
      pids.add(pid);
      child.once('exit', () => pids.delete(pid));
    }
    return child;
  };
}
