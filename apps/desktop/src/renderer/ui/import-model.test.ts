import { describe, expect, it } from 'vitest';
import type { ClaudeCodeSessionItem, ExportConversationItem } from '@agentverse/protocol';
import { conversationConfirmation, conversationRows, matches, MAX_IMPORT_ROWS, messageCountLabel, relativeTime, sessionConfirmation, sessionRows, sessionsIntro } from './import-model.js';

const NOW = Date.parse('2026-12-06T12:00:00Z');

function session(overrides: Partial<ClaudeCodeSessionItem> = {}): ClaudeCodeSessionItem {
  return {
    sessionId: 's1',
    projectName: 'garden-planner',
    projectPath: '/home/you/projects/garden-planner',
    title: 'Add a frost warning',
    lastActiveAt: '2026-12-06T09:00:00Z',
    messageCount: 12,
    partial: false,
    alreadyHere: false,
    ...overrides,
  };
}

function conversation(overrides: Partial<ExportConversationItem> = {}): ExportConversationItem {
  return { conversationId: 'c1', title: 'Sourdough starter', lastActiveAt: '2026-12-05T12:00:00Z', messageCount: 1, alreadyHere: false, ...overrides };
}

describe('the import list', () => {
  it('labels a session with its project, title, time and count, its full path as the tooltip', () => {
    expect(sessionRows([session()], '', NOW).rows).toEqual([
      { id: 's1', title: 'Add a frost warning', project: 'garden-planner', tooltip: '/home/you/projects/garden-planner', details: '3 hours ago · 12 messages', alreadyHere: false },
    ]);
    expect(sessionRows([session({ partial: true, messageCount: 200, alreadyHere: true })], '', NOW).rows[0]).toMatchObject({ details: '3 hours ago · at least 200 messages', alreadyHere: true });
  });

  it('filters by project and title, every word, ignoring case', () => {
    const sessions = [session({ sessionId: 'a' }), session({ sessionId: 'b', projectName: 'recipe-box', projectPath: '/p/recipe-box', title: 'Rounding bug' })];
    expect(sessionRows(sessions, 'RECIPE', NOW).rows.map((r) => r.id)).toEqual(['b']);
    expect(sessionRows(sessions, 'frost garden', NOW).rows.map((r) => r.id)).toEqual(['a']);
    expect(sessionRows(sessions, 'frost recipe', NOW)).toEqual({ rows: [], note: 'No session matches the search.' });
    expect(sessionRows([], '', NOW).note).toBe('No Claude Code sessions were found on this computer.');
  });

  it('says where it looked when no session was found, and keeps the plain words without a folder', () => {
    expect(sessionRows([], '', NOW, 0, '/home/you/.claude').note).toBe('No Claude Code sessions were found on this computer. Looked in /home/you/.claude.');
    expect(sessionRows([], 'frost', NOW, 0, '/home/you/.claude').note).toBe('No session matches the search.');
  });

  it('says above the list how many sessions this computer has and where, and what is not in that folder', () => {
    const elsewhere = 'Sessions from other computers (even ones you followed with Remote Control) and chats from claude.ai are not saved in this folder; for claude.ai chats, use the "claude.ai export" tab.';
    expect(sessionsIntro(12, 12, '/home/you/.claude')).toBe(`Found 12 Claude Code sessions on this computer, in /home/you/.claude. ${elsewhere}`);
    expect(sessionsIntro(1, 1, '/home/you/.claude')).toContain('Found 1 Claude Code session on this computer,');
    expect(sessionsIntro(200, 205, '/home/you/.claude')).toBe(`Found 205 Claude Code sessions on this computer, in /home/you/.claude; showing 200 of 205, the most recent. ${elsewhere}`);
    expect(sessionsIntro(0, 0, '/home/you/.claude')).toBe(`Found no Claude Code sessions on this computer, in /home/you/.claude. ${elsewhere}`);
  });

  it('says when the listing was capped, and caps what it shows', () => {
    expect(sessionRows([session()], '', NOW, 450).note).toBe('Showing the 1 most recent of 450 sessions.');
    const many = Array.from({ length: 250 }, (_, i) => conversation({ conversationId: `c${i}` }));
    const rows = conversationRows(many, '', NOW);
    expect(rows.rows).toHaveLength(MAX_IMPORT_ROWS);
    expect(rows.note).toBe('Showing 200 of 250. Search to find the others.');
  });

  it('labels and filters export conversations', () => {
    const rows = conversationRows([conversation(), conversation({ conversationId: 'c2', title: 'Coast walk', alreadyHere: true })], 'walk', NOW);
    expect(rows.rows).toEqual([{ id: 'c2', title: 'Coast walk', project: '', tooltip: 'Coast walk', details: 'yesterday · 1 message', alreadyHere: true }]);
    expect(conversationRows([], '', NOW).note).toBe('This export has no conversations with messages.');
  });

  it('words times and counts plainly', () => {
    expect(relativeTime('2026-12-06T11:59:50Z', NOW)).toBe('just now');
    expect(relativeTime('2026-12-06T11:59:00Z', NOW)).toBe('1 minute ago');
    expect(relativeTime('2026-12-06T11:00:00Z', NOW)).toBe('1 hour ago');
    expect(relativeTime('2026-12-02T12:00:00Z', NOW)).toBe('4 days ago');
    expect(relativeTime('nonsense', NOW)).toBe('at an unknown time');
    expect(messageCountLabel(1, false)).toBe('1 message');
    expect(messageCountLabel(0, false)).toBe('0 messages');
    expect(matches('', 'anything')).toBe(true);
  });
});

describe('the import confirmation', () => {
  it('offers the session’s own folder first, saying it is the real folder and starts at "ask always"', () => {
    const confirmation = sessionConfirmation(session({ messageCount: 500 }));
    expect(confirmation.preselected).toBe('session-folder');
    expect(confirmation.summary).toContain('last 300 messages');
    const [own, village] = confirmation.choices;
    expect(own).toMatchObject({ id: 'session-folder', refusal: undefined });
    expect(own?.detail).toContain('real folder /home/you/projects/garden-planner');
    expect(own?.detail).toContain('"ask always"');
    expect(village).toMatchObject({ id: 'village', refusal: undefined });
    expect(village?.detail).toContain('not continued');
  });

  it('makes the own folder unavailable, with the reason, when it cannot be used', () => {
    const confirmation = sessionConfirmation(session({ ownFolderRefusal: 'The folder /old no longer exists, so the session cannot continue there.' }));
    expect(confirmation.preselected).toBe('village');
    expect(confirmation.choices[0]?.refusal).toContain('no longer exists');
  });

  it('says what importing an export conversation does', () => {
    expect(conversationConfirmation(conversation({ messageCount: 4 }))).toContain('last 4 messages of "Sourdough starter"');
  });
});
