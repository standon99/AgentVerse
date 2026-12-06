import { describe, expect, it } from 'vitest';
import { formatRunning, ghostCardContent } from './ghost-card.js';

describe('formatRunning', () => {
  it('counts seconds, then minutes and seconds, then hours and minutes', () => {
    expect(formatRunning(-500)).toBe('0s');
    expect(formatRunning(12_400)).toBe('12s');
    expect(formatRunning(185_000)).toBe('3m 05s');
    expect(formatRunning(3_720_000)).toBe('1h 02m');
  });
});

describe('ghostCardContent', () => {
  const started = Date.parse('2026-12-06T10:00:00.000Z');

  it('shows the title, the type with the running time, and the last activity lines', () => {
    const content = ghostCardContent(
      { id: 'a1', title: 'Survey the workspace', subagentType: 'Explore', startedAt: '2026-12-06T10:00:00.000Z', activity: ['Looking for **/*.md', 'Reading notes.md'] },
      started + 42_000,
    );
    expect(content).toEqual({ title: 'Survey the workspace', meta: 'Explore · running 42s', lines: ['Looking for **/*.md', 'Reading notes.md'] });
  });

  it('leaves out a missing type and keeps at most five short lines', () => {
    const activity = ['1', '2', '3', '4', '5', '6', `Running: ${'x'.repeat(200)}`];
    const content = ghostCardContent({ id: 'a1', title: 'Check', startedAt: '2026-12-06T10:00:00.000Z', activity }, started + 61_000);
    expect(content.meta).toBe('running 1m 01s');
    expect(content.lines).toHaveLength(5);
    expect(content.lines[0]).toBe('3');
    expect(content.lines.at(-1)?.length).toBeLessThanOrEqual(72);
  });
});
