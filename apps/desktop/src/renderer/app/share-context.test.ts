import { describe, expect, it } from 'vitest';
import type { ShareContextReply, VillagerId } from '@agentverse/protocol';
import { runShareContext, sharePairs, type ShareRunDeps } from './share-context.js';

const mia = 'mia' as VillagerId;
const bram = 'bram' as VillagerId;

function setup(reply: (from: VillagerId) => ShareContextReply | Error) {
  const toasts: string[] = [];
  const shown: VillagerId[] = [];
  const deps: ShareRunDeps = {
    shareContext: async (from) => {
      const result = reply(from);
      if (result instanceof Error) throw result;
      return result;
    },
    nameOf: (id) => (id === mia ? 'Mia' : id === bram ? 'Bram' : undefined),
    toast: (text, tone) => toasts.push(`${tone}: ${text}`),
    showReceived: (id) => shown.push(id),
  };
  return { deps, toasts, shown };
}

describe('sharePairs', () => {
  it('orders who tells whom for each direction', () => {
    expect(sharePairs('carried-tells-target', mia, bram)).toEqual([[mia, bram]]);
    expect(sharePairs('target-tells-carried', mia, bram)).toEqual([[bram, mia]]);
    expect(sharePairs('both', mia, bram)).toEqual([[mia, bram], [bram, mia]]);
  });
});

describe('runShareContext', () => {
  it('toasts a success and opens the listener so the context note shows at once', async () => {
    const { deps, toasts, shown } = setup(() => ({ ok: true }));
    await runShareContext(deps, sharePairs('carried-tells-target', mia, bram));
    expect(toasts).toEqual(['info: Mia shared their context with Bram.']);
    expect(shown).toEqual([bram]);
  });

  it('toasts the reason of a refusal and opens nothing', async () => {
    const { deps, toasts, shown } = setup(() => ({ ok: false, reason: 'Mia has no conversation yet, so there is nothing to share.' }));
    await runShareContext(deps, sharePairs('carried-tells-target', mia, bram));
    expect(toasts).toEqual(['refusal: Mia has no conversation yet, so there is nothing to share.']);
    expect(shown).toEqual([]);
  });

  it('catches a thrown error and shows it, never dropping it', async () => {
    const { deps, toasts, shown } = setup(() => new Error('The connection to the app was lost'));
    await expect(runShareContext(deps, sharePairs('both', mia, bram))).resolves.toBeUndefined();
    expect(toasts).toEqual([
      'refusal: Could not share context: The connection to the app was lost',
      'refusal: Could not share context: The connection to the app was lost',
    ]);
    expect(shown).toEqual([]);
  });

  it('gives each way its own toast when one way works and the other is refused', async () => {
    const { deps, toasts, shown } = setup((from) => (from === mia ? { ok: true } : { ok: false, reason: 'Mia is busy with a task. Share again when it has finished.' }));
    await runShareContext(deps, sharePairs('both', mia, bram));
    expect(toasts).toEqual(['info: Mia shared their context with Bram.', 'refusal: Mia is busy with a task. Share again when it has finished.']);
    expect(shown).toEqual([bram]);
  });
});
