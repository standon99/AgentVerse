import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLAUDE_IDLE_MS, MAX_IDLE_CLAUDE_PROCESSES, type ScheduleIdle } from './idle-processes.js';
import { SESSION, workspaceDir, sdk, init, toolResult, startHelper, result, harness, profile } from './claude-test-harness.js';

function idleClock() {
  let now = 0;
  const pending = new Map<() => void, number>();
  const schedule: ScheduleIdle = (ms, stop) => {
    pending.set(stop, now + ms);
    return () => pending.delete(stop);
  };
  return {
    schedule,
    advance: (ms: number) => {
      now += ms;
      for (const [stop, deadline] of pending) if (deadline <= now) stop();
    },
    pending,
  };
}

describe('Claude Code idle eviction', () => {
  it('silently stops at five minutes and resumes the same session on the next prompt', async () => {
    const clock = idleClock();
    const h = harness((_prompt, q) => q.emit(init(), result(0)), {}, undefined, clock.schedule);
    await h.runtime.sendPrompt(profile(), 'first');
    await h.next('turn-finished');
    const events = h.events.length;
    clock.advance(CLAUDE_IDLE_MS - 1);
    expect(h.queries[0]?.closed).toBe(false);
    clock.advance(1);
    expect(h.queries[0]?.closed).toBe(true);
    expect(h.events).toHaveLength(events);
    await h.runtime.sendPrompt(profile(), 'second');
    await h.next('turn-finished', events);
    expect(h.queries[1]?.options.resume).toBe(SESSION);
    await h.runtime.sleep('v1');
    expect(clock.pending.size).toBe(0);
  });

  it('clears the timer while a newly accepted prompt or permission is pending', async () => {
    const clock = idleClock();
    let approval: Promise<'allow' | 'deny'> | undefined;
    const h = harness((prompt, q) => {
      if (prompt === 'second') {
        approval = q.useTool('Write', { file_path: path.join(workspaceDir, 'test.md'), content: 'x' });
      } else q.emit(result(0));
    }, {}, undefined, clock.schedule);
    await h.runtime.sendPrompt(profile('ask-always'), 'first');
    await h.next('turn-finished');
    clock.advance(CLAUDE_IDLE_MS - 1);
    const accepting = h.runtime.sendPrompt(profile('ask-always'), 'second');
    expect(clock.pending.size).toBe(0);
    clock.advance(CLAUDE_IDLE_MS);
    await accepting;
    const request = await h.next('permission-request');
    clock.advance(CLAUDE_IDLE_MS);
    expect(h.queries[0]?.closed).toBe(false);
    // Even a result arriving before the approval is resolved cannot make this process idle.
    const before = h.events.length;
    h.queries[0]?.emit(result(0));
    await h.next('turn-finished', before);
    clock.advance(CLAUDE_IDLE_MS);
    expect(h.queries[0]?.closed).toBe(false);
    h.runtime.resolvePermission('v1', request.request.id, { behavior: 'allow' });
    expect(await approval).toBe('allow');
    clock.advance(CLAUDE_IDLE_MS);
    expect(h.queries[0]?.closed).toBe(true);
    await h.runtime.dispose();
  });

  it('waits for a background helper and other background tasks after a turn result', async () => {
    const clock = idleClock();
    const h = harness((_prompt, q) => q.emit(
      startHelper('helper', 'Wait'),
      toolResult('helper', null, { tool_use_result: { status: 'async_launched' } }),
      sdk({ type: 'system', subtype: 'task_started', task_id: 'some-helper', tool_use_id: 'helper' }),
      sdk({ type: 'system', subtype: 'task_started', task_id: 'shell' }),
      result(0),
    ), {}, undefined, clock.schedule);
    await h.runtime.sendPrompt(profile(), 'start work');
    await h.next('turn-finished');
    clock.advance(CLAUDE_IDLE_MS);
    expect(h.queries[0]?.closed).toBe(false);
    h.queries[0]?.emit(sdk({ type: 'system', subtype: 'task_notification', task_id: 'some-helper' }));
    await Promise.resolve();
    clock.advance(CLAUDE_IDLE_MS);
    expect(h.queries[0]?.closed).toBe(false);
    h.queries[0]?.emit(sdk({ type: 'system', subtype: 'task_notification', task_id: 'shell' }));
    await Promise.resolve();
    clock.advance(CLAUDE_IDLE_MS);
    expect(h.queries[0]?.closed).toBe(true);
    await h.runtime.dispose();
  });

  it('caps idle processes in least-recently-used order and keeps busy villagers out of the count', async () => {
    const clock = idleClock();
    const h = harness((prompt, q) => {
      if (prompt !== 'busy') q.emit(result(0));
    }, {}, undefined, clock.schedule);
    await h.runtime.sendPrompt(profile('ask-risky', { id: 'busy' }), 'busy');
    for (let index = 0; index <= MAX_IDLE_CLAUDE_PROCESSES; index++) {
      const before = h.events.length;
      await h.runtime.sendPrompt(profile('ask-risky', { id: `idle-${index}` }), 'idle');
      await h.next('turn-finished', before);
    }
    expect(h.queries.map((query) => query.closed)).toEqual([false, true, false, false, false]);
    expect(clock.pending.size).toBe(MAX_IDLE_CLAUDE_PROCESSES);
    await h.runtime.dispose();
    expect(clock.pending.size).toBe(0);
  });
});
