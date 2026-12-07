import { describe, expect, it } from 'vitest';
import type { AgentEvent, PermissionRequest, VillagerView } from '@agent-village/protocol';
import { villagerReducer, type ReducerContext, type VillagerUserAction } from './villager-reducer.js';

const ID = 'v1';
const NOW = '2026-12-05T10:00:00.000Z';
const EARLIER = '2026-12-01T10:00:00.000Z';

function makeView(overrides: Partial<VillagerView> = {}): VillagerView {
  return {
    profile: {
      id: ID,
      name: 'Pip',
      providerId: 'simulated',
      model: 'm',
      trust: 'ask-risky',
      workspaceDir: '/w',
      createdAt: EARLIER,
      lastActiveAt: EARLIER,
    },
    activity: 'idle',
    journal: [],
    ...overrides,
  };
}

function context(): ReducerContext {
  let n = 0;
  return { now: NOW, newEntryId: () => `e${++n}` };
}

function agent(view: VillagerView, event: AgentEvent) {
  return villagerReducer(view, { source: 'agent', event }, context());
}

function user(view: VillagerView, action: VillagerUserAction) {
  return villagerReducer(view, { source: 'user', action }, context());
}

const request: PermissionRequest = { id: 'p1', toolName: 'Bash', summary: 'Run: npm test', risk: 'risky' };

describe('villagerReducer: agent events', () => {
  it('moves idle to working on turn-started and records activity time', () => {
    const result = agent(makeView(), { type: 'turn-started', villagerId: ID });
    expect(result.view.activity).toBe('working');
    expect(result.view.profile.lastActiveAt).toBe(NOW);
    expect(result.profileChanged).toBe(true);
    expect(result.appended).toEqual([]);
  });

  it('moves has-result back to working when a new turn starts', () => {
    const result = agent(makeView({ activity: 'has-result' }), { type: 'turn-started', villagerId: ID });
    expect(result.view.activity).toBe('working');
  });

  it('keeps status lines out of the journal and pushes no snapshot for them', () => {
    const view = makeView({ activity: 'working' });
    const result = agent(view, { type: 'status', villagerId: ID, kind: 'tool', text: ' Reading files ' });
    expect(result.view).toBe(view);
    expect(result.appended).toEqual([]);
    expect(result.profileChanged).toBe(false);
  });

  it('keeps status entries already stored by older versions', () => {
    const legacy = makeView({ journal: [{ id: 'old', at: EARLIER, role: 'status', text: 'Reading notes.md' }] });
    const result = agent(legacy, { type: 'message', villagerId: ID, text: 'Hi' });
    expect(result.view.journal.map((e) => e.role)).toEqual(['status', 'assistant']);
  });

  it('returns the same view for text deltas, so no snapshot is pushed', () => {
    const view = makeView({ activity: 'working' });
    const result = agent(view, { type: 'text-delta', villagerId: ID, text: 'hel' });
    expect(result.view).toBe(view);
    expect(result.appended).toEqual([]);
    expect(result.profileChanged).toBe(false);
  });

  it('journals completed assistant messages', () => {
    const result = agent(makeView({ activity: 'working' }), { type: 'message', villagerId: ID, text: 'Done.' });
    expect(result.appended.map((e) => [e.role, e.text])).toEqual([['assistant', 'Done.']]);
    expect(result.view.profile.lastActiveAt).toBe(NOW);
  });

  it('ignores empty messages', () => {
    const view = makeView({ activity: 'working' });
    expect(agent(view, { type: 'message', villagerId: ID, text: '   ' }).appended).toEqual([]);
  });

  it('waits for approval on a permission request and keeps the request', () => {
    const result = agent(makeView({ activity: 'working' }), { type: 'permission-request', villagerId: ID, request });
    expect(result.view.activity).toBe('waiting-approval');
    expect(result.view.pendingPermission).toEqual(request);
    // The request is shown inline from pendingPermission; only its outcome is journalled.
    expect(result.appended).toEqual([]);
  });

  it('returns to working when the pending request is resolved', () => {
    const waiting = makeView({ activity: 'waiting-approval', pendingPermission: request });
    const result = agent(waiting, {
      type: 'permission-resolved',
      villagerId: ID,
      requestId: 'p1',
      decision: { behavior: 'deny', message: 'not now' },
      automatic: false,
    });
    expect(result.view.activity).toBe('working');
    expect(result.view.pendingPermission).toBeUndefined();
    expect('pendingPermission' in result.view).toBe(false);
    expect(result.appended[0]?.text).toBe('Denied: Run: npm test (not now)');
  });

  it('ignores a resolution for a different request', () => {
    const waiting = makeView({ activity: 'waiting-approval', pendingPermission: request });
    const result = agent(waiting, {
      type: 'permission-resolved',
      villagerId: ID,
      requestId: 'other',
      decision: { behavior: 'allow' },
      automatic: false,
    });
    expect(result.view).toBe(waiting);
  });

  it('stays quiet about automatic allows but records automatic denials', () => {
    const working = makeView({ activity: 'working' });
    const allow = agent(working, { type: 'permission-resolved', villagerId: ID, requestId: 'x', decision: { behavior: 'allow' }, automatic: true });
    expect(allow.view).toBe(working);
    const deny = agent(working, { type: 'permission-resolved', villagerId: ID, requestId: 'x', decision: { behavior: 'deny' }, automatic: true });
    expect(deny.view.activity).toBe('working');
    expect(deny.appended[0]?.text).toBe('Denied automatically');
  });

  it('stores the session id so the villager can resume', () => {
    const result = agent(makeView(), { type: 'session', villagerId: ID, sessionId: 's-123' });
    expect(result.view.profile.sessionId).toBe('s-123');
    expect(result.profileChanged).toBe(true);
  });

  it('does not report a profile change when the session id is unchanged', () => {
    const view = makeView();
    const withSession = { ...view, profile: { ...view.profile, sessionId: 's' } };
    const result = agent(withSession, { type: 'session', villagerId: ID, sessionId: 's' });
    expect(result.view).toBe(withSession);
  });

  it('has a result when a turn completes', () => {
    const result = agent(makeView({ activity: 'working' }), {
      type: 'turn-finished',
      villagerId: ID,
      result: { status: 'completed' },
    });
    expect(result.view.activity).toBe('has-result');
    expect(result.appended).toEqual([]);
  });

  it('brings a failed turn to the user with a note', () => {
    const result = agent(makeView({ activity: 'working' }), {
      type: 'turn-finished',
      villagerId: ID,
      result: { status: 'failed', errorMessage: 'boom' },
    });
    expect(result.view.activity).toBe('has-result');
    expect(result.appended[0]?.text).toBe('The turn failed: boom');
  });

  it('goes idle when a turn is interrupted, clearing any pending request', () => {
    const waiting = makeView({ activity: 'waiting-approval', pendingPermission: request });
    const result = agent(waiting, { type: 'turn-finished', villagerId: ID, result: { status: 'interrupted' } });
    expect(result.view.activity).toBe('idle');
    expect(result.view.pendingPermission).toBeUndefined();
    expect(result.appended[0]?.text).toBe('Interrupted.');
  });

  it('journals errors without changing activity', () => {
    const result = agent(makeView({ activity: 'working' }), { type: 'error', villagerId: ID, code: 'auth', message: 'bad key' });
    expect(result.view.activity).toBe('working');
    expect(result.appended[0]).toEqual({ id: 'e1', at: NOW, role: 'system', text: 'Error (auth): bad key' });
  });

  it('does not mutate the input view', () => {
    const view = makeView({ activity: 'working' });
    const frozen = Object.freeze({ ...view, profile: Object.freeze({ ...view.profile }), journal: Object.freeze([]) });
    expect(() => agent(frozen, { type: 'message', villagerId: ID, text: 'hi' })).not.toThrow();
    expect(frozen.journal).toEqual([]);
  });

  it('runs a whole turn with an approval', () => {
    let view = makeView();
    const events: AgentEvent[] = [
      { type: 'turn-started', villagerId: ID },
      { type: 'session', villagerId: ID, sessionId: 's1' },
      { type: 'status', villagerId: ID, kind: 'thinking', text: 'Planning' },
      { type: 'permission-request', villagerId: ID, request },
      { type: 'permission-resolved', villagerId: ID, requestId: 'p1', decision: { behavior: 'allow' }, automatic: false },
      { type: 'text-delta', villagerId: ID, text: 'All ' },
      { type: 'message', villagerId: ID, text: 'All tests pass.' },
      { type: 'turn-finished', villagerId: ID, result: { status: 'completed' } },
    ];
    const activities: string[] = [];
    for (const event of events) {
      view = agent(view, event).view;
      activities.push(view.activity);
    }
    expect(activities).toEqual(['working', 'working', 'working', 'waiting-approval', 'working', 'working', 'working', 'has-result']);
    expect(view.journal.map((e) => [e.role, e.text])).toEqual([
      ['system', 'Allowed: Run: npm test'],
      ['assistant', 'All tests pass.'],
    ]);
    expect(view.profile.sessionId).toBe('s1');
  });
});

describe('villagerReducer: user actions', () => {
  it('journals a prompt and marks the villager active', () => {
    const result = user(makeView(), { type: 'prompt-sent', text: 'Fix the bug' });
    expect(result.appended.map((e) => [e.role, e.text])).toEqual([['user', 'Fix the bug']]);
    expect(result.view.profile.lastActiveAt).toBe(NOW);
    expect(result.view.activity).toBe('idle');
  });

  it('treats a new prompt as having seen the previous result', () => {
    expect(user(makeView({ activity: 'has-result' }), { type: 'prompt-sent', text: 'Next' }).view.activity).toBe('idle');
  });

  it('wakes a dormant villager and ignores wake otherwise', () => {
    expect(user(makeView({ activity: 'dormant' }), { type: 'wake' }).view.activity).toBe('idle');
    const working = makeView({ activity: 'working' });
    expect(user(working, { type: 'wake' }).view).toBe(working);
  });

  it('marks a result seen only when there is one', () => {
    expect(user(makeView({ activity: 'has-result' }), { type: 'result-seen' }).view.activity).toBe('idle');
    const working = makeView({ activity: 'working' });
    expect(user(working, { type: 'result-seen' }).view).toBe(working);
  });

  it('applies a profile patch and reports the change', () => {
    const result = user(makeView(), { type: 'profile-patched', patch: { name: 'Bramble', trust: 'free-rein' } });
    expect(result.view.profile.name).toBe('Bramble');
    expect(result.view.profile.trust).toBe('free-rein');
    expect(result.profileChanged).toBe(true);
  });

  it('treats an identical patch as no change', () => {
    const view = makeView();
    expect(user(view, { type: 'profile-patched', patch: { name: 'Pip' } }).view).toBe(view);
  });

  it('adds system notes to the journal', () => {
    const result = user(makeView(), { type: 'system-note', text: 'Could not start' });
    expect(result.appended[0]?.role).toBe('system');
  });
});

describe('villagerReducer: chat titles', () => {
  it('names the conversation after the first prompt, and saves it', () => {
    const result = user(makeView(), { type: 'prompt-sent', text: 'Fix the login bug. Then the tests.' });
    expect(result.view.profile.chatTitle).toEqual({ text: 'Fix the login bug', source: 'automatic' });
    expect(result.profileChanged).toBe(true);
  });

  it('keeps the automatic title when later prompts arrive', () => {
    const first = user(makeView(), { type: 'prompt-sent', text: 'Fix the login bug' }).view;
    const second = user(first, { type: 'prompt-sent', text: 'Now write the release notes' }).view;
    expect(second.profile.chatTitle).toEqual({ text: 'Fix the login bug', source: 'automatic' });
  });

  it('takes an older first prompt over the new one for a conversation that has no title yet', () => {
    const view = makeView({ journal: [{ id: 'old', at: EARLIER, role: 'user', text: 'Tidy the notes' }] });
    const result = user(view, { type: 'prompt-sent', text: 'And now the tests' });
    expect(result.view.profile.chatTitle?.text).toBe('Tidy the notes');
  });

  it('never writes over a title the user typed', () => {
    const view = makeView({ profile: { ...makeView().profile, chatTitle: { text: 'The big refactor', source: 'manual' } } });
    const result = user(view, { type: 'prompt-sent', text: 'Fix the login bug' });
    expect(result.view.profile.chatTitle).toEqual({ text: 'The big refactor', source: 'manual' });
  });

  it('sets a manual title from a patch, and empty text hands it back to the first prompt', () => {
    const prompted = user(makeView(), { type: 'prompt-sent', text: 'Fix the login bug' }).view;
    const renamed = user(prompted, { type: 'profile-patched', patch: { chatTitle: 'Login work' } });
    expect(renamed.view.profile.chatTitle).toEqual({ text: 'Login work', source: 'manual' });
    expect(renamed.profileChanged).toBe(true);
    const back = user(renamed.view, { type: 'profile-patched', patch: { chatTitle: '' } });
    expect(back.view.profile.chatTitle).toEqual({ text: 'Fix the login bug', source: 'automatic' });
  });

  it('clears a manual title to none when nobody has written yet', () => {
    const named = user(makeView(), { type: 'profile-patched', patch: { chatTitle: 'Plans' } }).view;
    const cleared = user(named, { type: 'profile-patched', patch: { chatTitle: '' } });
    expect(cleared.view.profile.chatTitle).toBeUndefined();
    expect('chatTitle' in cleared.view.profile).toBe(false);
    expect(cleared.profileChanged).toBe(true);
  });

  it('changes the look through the same profile patch', () => {
    const result = user(makeView(), { type: 'profile-patched', patch: { look: { preset: 'wizard' } } });
    expect(result.view.profile.look).toEqual({ preset: 'wizard' });
    expect(result.profileChanged).toBe(true);
  });
});
