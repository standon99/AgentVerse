import type { WorldFeature, WorldView } from '@agent-village/protocol';
import { describe, expect, it } from 'vitest';
import { WorldState } from './world-state.js';

const hall: WorldFeature = { id: 'hall', kind: 'town_hall', x: 1, y: 1, w: 4, h: 3 };
const site: WorldFeature = { id: 'site', kind: 'construction_site', x: 6, y: 6, w: 2, h: 2, site: { feature: 'hut', progress: 0.2 } };

const view: WorldView = {
  seed: '1',
  width: 10,
  height: 10,
  timeMs: 1000,
  dayPhase: 'day',
  weather: 'clear',
  weatherHeld: false,
  mode: 'creative',
  resources: { wood: 0, stone: 0 },
  ground: Array.from({ length: 100 }, () => 'grass'),
  water: Array.from({ length: 100 }, () => 0),
  features: [hall, site],
  animals: [],
  villagers: [{ id: 'mia', name: 'Mia', x: 0, y: 0, facing: 's', movement: null, action: null, task: null, busy: false, held: false }],
  featureKinds: [],
  centre: { x: 5, y: 5 },
};

function loaded(): WorldState {
  const state = new WorldState(() => 0);
  state.load(view);
  return state;
}

describe('WorldState sky', () => {
  it('tells listeners when the weather or the time of day changes, and after a load', () => {
    const state = new WorldState(() => 0);
    let calls = 0;
    state.subscribe({ sky: () => calls++ });
    state.load(view);
    expect(calls).toBe(1);
    state.apply({ timeMs: 1100, changes: [{ type: 'weather', weather: 'rain' }] });
    state.apply({ timeMs: 1200, changes: [{ type: 'day-phase', phase: 'night', day: 1 }] });
    state.apply({ timeMs: 1300, changes: [{ type: 'displaced', villagerId: 'mia', to: { x: 1, y: 1 } }] });
    expect(calls).toBe(3);
    expect(state.weather).toBe('rain');
    expect(state.dayPhase).toBe('night');
  });

  it('knows whether the weather is held, from a load and from changes, and tells listeners', () => {
    const state = new WorldState(() => 0);
    let calls = 0;
    state.subscribe({ sky: () => calls++ });
    state.load({ ...view, weather: 'fog', weatherHeld: true });
    expect(state.weatherHeld).toBe(true);
    state.apply({ timeMs: 1100, changes: [{ type: 'weather-hold', held: false }] });
    expect(state.weatherHeld).toBe(false);
    state.apply({ timeMs: 1200, changes: [{ type: 'weather', weather: 'rain' }, { type: 'weather-hold', held: true }] });
    expect(state).toMatchObject({ weather: 'rain', weatherHeld: true });
    expect(calls).toBe(3);
    state.load(view);
    expect(state.weatherHeld).toBe(false);
  });
});

describe('WorldState features with footprints', () => {
  it('finds a building from any of its tiles and lists it once', () => {
    const state = loaded();
    expect(state.featureAt(4, 3)?.id).toBe('hall');
    expect(state.featureAt(5, 3)).toBeUndefined();
    expect([...state.features()].map((f) => f.id).sort()).toEqual(['hall', 'site']);
  });

  it('clears the whole footprint when the feature goes, and reports what was there', () => {
    const state = loaded();
    const seen: string[] = [];
    state.subscribe({ feature: (x, y, before, after) => seen.push(`${x},${y} ${before?.kind}->${after?.kind}`) });
    state.apply({ timeMs: 1100, changes: [{ type: 'feature', x: 1, y: 1, feature: null }] });
    expect(state.featureAt(4, 3)).toBeUndefined();
    expect([...state.features()]).toHaveLength(1);
    expect(seen).toEqual(['1,1 town_hall->undefined']);
  });

  it('moves a feature with its footprint, as a removal and an arrival', () => {
    const state = loaded();
    const seen: string[] = [];
    state.subscribe({ feature: (x, y, before, after) => seen.push(`${x},${y} ${before ? 'from' : ''}${after ? 'to' : ''}`) });
    state.apply({ timeMs: 1100, changes: [{ type: 'feature-moved', from: { x: 1, y: 1 }, feature: { ...hall, x: 0, y: 6 } }] });
    expect(state.featureAt(1, 1)).toBeUndefined();
    expect(state.featureAt(3, 8)?.id).toBe('hall');
    expect(seen).toEqual(['1,1 from', '0,6 to']);
  });

  it('updates a site as it progresses and lets it become a building in place', () => {
    const state = loaded();
    const seen: number[] = [];
    state.subscribe({ feature: (_x, _y, _before, after) => seen.push(after?.site?.progress ?? -1) });
    state.apply({ timeMs: 1100, changes: [{ type: 'site-progress', featureId: 'site', progress: 0.7 }] });
    expect(state.featureAt(7, 7)?.site?.progress).toBe(0.7);
    state.apply({ timeMs: 1200, changes: [{ type: 'feature', x: 6, y: 6, feature: { id: 'site', kind: 'hut', x: 6, y: 6, w: 2, h: 2 } }] });
    expect(state.featureAt(7, 7)?.kind).toBe('hut');
    expect(seen).toEqual([0.7, -1]);
  });

  it('puts a displaced villager where the world moved it, and keeps the weather', () => {
    const state = loaded();
    state.apply({ timeMs: 1100, changes: [{ type: 'displaced', villagerId: 'mia', to: { x: 3, y: 4 } }, { type: 'weather', weather: 'storm' }] });
    expect(state.villager('mia')?.motion.restingTile).toEqual({ x: 3, y: 4 });
    expect(state.weather).toBe('storm');
  });
});

describe('WorldState for the map editor', () => {
  it('counts open construction sites, and the sites of one build', () => {
    const state = loaded();
    expect(state.siteCount()).toBe(1);
    state.apply({
      timeMs: 1100,
      changes: [{ type: 'feature', x: 0, y: 8, feature: { id: 's2', kind: 'construction_site', x: 0, y: 8, site: { feature: null, progress: 0, placementId: 'p1' } } }],
    });
    expect(state.siteCount()).toBe(2);
    expect(state.siteCountOf('p1')).toBe(1);
    expect(state.siteCountOf('nope')).toBe(0);
  });

  it('finds a feature by id and learns kinds that appear later without replacing known ones', () => {
    const state = loaded();
    expect(state.featureById('hall')?.kind).toBe('town_hall');
    state.learnKinds([{ id: 'custom:flag', label: 'flag', tags: ['custom'], blocksMovement: false }]);
    state.learnKinds([{ id: 'custom:flag', label: 'changed', tags: [], blocksMovement: true }]);
    expect(state.kind('custom:flag')).toMatchObject({ label: 'flag', blocksMovement: false });
  });
});

it('applies live mode, resource and site-status updates together', () => {
  const state = new WorldState(() => 0);
  state.load(view);
  let updates = 0;
  state.subscribe({ game: () => updates++ });
  state.apply({ timeMs: 1200, changes: [
    { type: 'mode', mode: 'survival' },
    { type: 'resources', resources: { wood: 4, stone: 0 } },
    { type: 'site-status', featureId: 'site', status: 'needs stone: place a mine' },
  ] });
  expect(state.gameMode).toBe('survival');
  expect(state.resources).toEqual({ wood: 4, stone: 0 });
  expect(state.siteStatus('site')).toBe('needs stone: place a mine');
  expect(updates).toBe(1);
  state.apply({ timeMs: 1300, changes: [{ type: 'site-status', featureId: 'site', status: null }] });
  expect(state.siteStatus('site')).toBeNull();
});
