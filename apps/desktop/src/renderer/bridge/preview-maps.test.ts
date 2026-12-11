import { expect, it, vi } from 'vitest';
import { SimulatedBridge } from './simulated-bridge.js';

it('lists and loads the bundled Home town map in the browser preview', async () => {
  vi.useFakeTimers();
  try {
    const bridge = new SimulatedBridge('town', 3);
    const maps = await bridge.getMaps();
    expect(maps).toMatchObject({ ok: true, view: { base: expect.arrayContaining([
      expect.objectContaining({ id: 'home-town', width: 64, height: 40 }),
    ]) } });
    expect(await bridge.mapCommand({ type: 'load-base', id: 'home-town' })).toMatchObject({
      ok: true, view: { current: { name: 'Home town', width: 72, height: 45 } },
    });
  } finally {
    vi.useRealTimers();
  }
});
