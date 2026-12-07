import { expect, it } from 'vitest';
import { allocateSiteWork, workOrder, type Worker, type WorkSite } from './site-work.js';

const idle = (id: string, carrying: Worker['carrying'] = {}): Worker => ({ id, carrying, idle: true, job: null });
const supply = { carryLimit: () => 8, obtainable: () => true };

it('reserves in-flight work and sends only the gatherers needed for the remaining loads', () => {
  const jobs = allocateSiteWork({
    ...supply,
    sites: [{ id: 'keep', missing: { stone: 5 } }],
    workers: [
      { ...idle('mining'), idle: false, job: { kind: 'gather', item: 'stone' } },
      { ...idle('hauling', { stone: 1 }), idle: false, job: { kind: 'site', siteId: 'keep' } },
      idle('carrier', { stone: 1 }), idle('fetcher'), idle('first'), idle('second'), idle('third'),
    ],
    stock: { stone: 1 },
  });
  expect([...jobs]).toEqual([
    ['carrier', { kind: 'deliver', siteId: 'keep' }],
    ['fetcher', { kind: 'fetch', siteId: 'keep' }],
    ['first', { kind: 'gather', item: 'stone' }],
  ]);
});

it('prioritises a mine and then earlier placements, using available workers for later sites', () => {
  const sites = workOrder<WorkSite & { placementId: string; isMine: boolean }>([
    { id: 'f6', placementId: 'p12', isMine: false, missing: { stone: 1 } },
    { id: 'f5', placementId: 'p4', isMine: false, missing: { stone: 1 } },
    { id: 'f7', placementId: 'p15', isMine: true, missing: { wood: 1 } },
  ]);
  expect(sites.map(({ id }) => id)).toEqual(['f7', 'f5', 'f6']);
  expect([...allocateSiteWork({ ...supply, sites, stock: {}, workers: [idle('a'), idle('b'), idle('c')] })]).toEqual([
    ['a', { kind: 'gather', item: 'wood' }],
    ['b', { kind: 'gather', item: 'stone' }],
    ['c', { kind: 'gather', item: 'stone' }],
  ]);
});
