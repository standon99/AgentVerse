import { expect, it, vi } from 'vitest';
import { searchVillage } from '../ui/search-model.js';
import { SimulatedBridge } from './simulated-bridge.js';

it('searches both sides of the saved town conversations through the existing snapshot', async () => {
  vi.useFakeTimers();
  try {
    const bridge = new SimulatedBridge('town', 3);
    const { villagers } = await bridge.getSnapshot();
    const search = searchVillage(villagers, 'release');
    let step = search.next();
    while (!step.done) step = search.next();
    expect(step.value.map(({ name, messageCount }) => [name, messageCount])).toEqual([['Moss', 2], ['Pip', 1]]);
  } finally {
    vi.useRealTimers();
  }
});
