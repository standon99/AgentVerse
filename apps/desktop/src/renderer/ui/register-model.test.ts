import { describe, expect, it } from 'vitest';
import type { VillagerActivity, VillagerProfile, VillagerView } from '@agent-village/protocol';
import { lookMenuEntries, NO_CONVERSATION, registerRows, removeQuestion } from './register-model.js';

function villager(id: string, name: string, lastActiveAt: string, activity: VillagerActivity = 'idle', extra: Partial<VillagerProfile> = {}): VillagerView {
  return {
    profile: {
      id,
      name,
      providerId: 'simulated',
      model: 'm',
      trust: 'ask-risky',
      workspaceDir: `/w/${id}`,
      createdAt: '2026-12-01T00:00:00Z',
      lastActiveAt,
      ...extra,
    },
    activity,
    journal: [],
  };
}

describe('registerRows', () => {
  it('puts the most recently active first, and ties in a stable order by name', () => {
    const rows = registerRows([
      villager('a', 'Otto', '2026-12-05T10:00:00Z'),
      villager('b', 'Mia', '2026-12-06T09:00:00Z'),
      villager('c', 'Lena', '2026-12-05T10:00:00Z'),
      villager('d', 'Bram', 'not a date'),
    ]);
    expect(rows.map((r) => r.name)).toEqual(['Mia', 'Lena', 'Otto', 'Bram']);
    // The same input in another order gives the same rows.
    const again = registerRows([villager('c', 'Lena', '2026-12-05T10:00:00Z'), villager('a', 'Otto', '2026-12-05T10:00:00Z')]);
    expect(again.map((r) => r.name)).toEqual(['Lena', 'Otto']);
  });

  it('says each state in a short word and marks the villagers that need the user', () => {
    const at = '2026-12-06T09:00:00Z';
    const rows = registerRows([
      villager('w', 'Working', at, 'working'),
      villager('a', 'Approval', at, 'waiting-approval'),
      villager('r', 'Result', at, 'has-result'),
      villager('d', 'Dormant', at, 'dormant'),
      villager('i', 'Idle', at, 'idle'),
    ]);
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(byName['Working']).toMatchObject({ state: 'Working', attention: false });
    expect(byName['Approval']).toMatchObject({ state: 'Waiting for you', attention: true });
    expect(byName['Result']).toMatchObject({ state: 'Has an answer', attention: true });
    expect(byName['Dormant']).toMatchObject({ state: 'Asleep', attention: false });
    expect(byName['Idle']).toMatchObject({ state: 'Idle', attention: false });
  });

  it('shows the chat title, or a muted placeholder when nobody has talked to the villager', () => {
    const at = '2026-12-06T09:00:00Z';
    const [titled, manual, untitled] = registerRows([
      villager('a', 'Ada', at, 'idle', { chatTitle: { text: 'Fix the login bug', source: 'automatic' } }),
      villager('b', 'Bram', at, 'idle', { chatTitle: { text: 'The big refactor', source: 'manual' } }),
      villager('c', 'Clara', at),
    ]);
    expect(titled).toMatchObject({ title: 'Fix the login bug', hasTitle: true, titleManual: false });
    expect(manual).toMatchObject({ title: 'The big refactor', hasTitle: true, titleManual: true });
    expect(untitled).toMatchObject({ title: NO_CONVERSATION, hasTitle: false, titleManual: false });
  });

  it('uses the look, or the plain one when a profile has none', () => {
    const at = '2026-12-06T09:00:00Z';
    const rows = registerRows([villager('a', 'Ada', at, 'idle', { look: { preset: 'wizard' } }), villager('b', 'Bram', at)]);
    expect(rows.map((r) => r.preset)).toEqual(['wizard', 'villager']);
  });

  it('says why a villager cannot be removed: mid-turn, or the last one', () => {
    const at = '2026-12-06T09:00:00Z';
    const rows = registerRows([villager('a', 'Ada', at, 'working'), villager('b', 'Bram', at, 'waiting-approval'), villager('c', 'Clara', at, 'dormant')]);
    expect(rows[0]?.removeRefusal).toContain('middle of a task');
    expect(rows[1]?.removeRefusal).toContain('middle of a task');
    expect(rows[2]?.removeRefusal).toBeUndefined();
    expect(registerRows([villager('a', 'Ada', at)])[0]?.removeRefusal).toContain('last villager');
  });

  it('has no rows for an empty village', () => {
    expect(registerRows([])).toEqual([]);
  });
});

describe('register wording and menus', () => {
  it('asks before removing, saying nothing is deleted', () => {
    expect(removeQuestion('Mia')).toBe("Remove Mia? Mia's conversation is archived, not deleted.");
  });

  it('lists every look by name with the current one marked', () => {
    const entries = lookMenuEntries([{ id: 'farmer', name: 'Farmer' }, { id: 'wizard', name: 'Wizard' }], 'wizard');
    expect(entries).toEqual([
      { id: 'farmer', label: 'Farmer', checked: false },
      { id: 'wizard', label: 'Wizard', checked: true },
    ]);
  });
});
