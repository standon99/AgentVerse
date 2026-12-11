import { describe, expect, it } from 'vitest';
import { mapConfirmation, mapResult, newestMaps } from './maps-section-model.js';

describe('the map settings model', () => {
  it('shows newest first and keeps the result to one sentence supplied by the operation', () => {
    const old = { id: 'one', name: 'First', savedAt: 1, width: 72, height: 45, seed: '1', buildings: 0 };
    const recent = { ...old, id: 'two', name: 'Recent', savedAt: 2 };
    expect(newestMaps([old, recent])).toEqual([recent, old]);
    expect(mapResult({ ok: false, reason: 'The map file is damaged.' })).toBe('The map file is damaged.');
    expect(mapResult({ ok: true, summary: 'Map loaded.', view: { current: old, base: [], saved: [recent] } })).toBe('Map loaded.');
  });

  it('explains what will change and describes the recovery copy', () => {
    for (const command of [{ type: 'wipe' }, { type: 'import' }, { type: 'generate' }, { type: 'load', id: 'one' }, { type: 'load-base', id: 'home-town' }] as const) {
      expect(mapConfirmation(command, 'First')).toContain('A copy of the current map is saved first.');
    }
    expect(mapConfirmation({ type: 'wipe' })).toContain('sites, placed objects, roads, tilled and painted ground');
    expect(mapConfirmation({ type: 'delete', id: 'one' }, 'First')).toContain('Permanently delete “First”');
    expect(mapConfirmation({ type: 'save', name: 'First', replace: true }, 'First')).toContain('earlier saved copy will be lost');
  });
});
