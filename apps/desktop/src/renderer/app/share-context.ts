import type { ShareContextReply, VillagerId } from '@agentverse/protocol';
import type { ShareDirection } from '../ui/share-choices.js';

/** Who tells whom, in the order the tellings run. */
export function sharePairs(direction: ShareDirection, carriedId: VillagerId, targetId: VillagerId): readonly (readonly [VillagerId, VillagerId])[] {
  if (direction === 'carried-tells-target') return [[carriedId, targetId]];
  if (direction === 'target-tells-carried') return [[targetId, carriedId]];
  return [[carriedId, targetId], [targetId, carriedId]];
}

export interface ShareRunDeps {
  shareContext(fromId: VillagerId, toId: VillagerId): Promise<ShareContextReply>;
  nameOf(id: VillagerId): string | undefined;
  toast(text: string, tone: 'info' | 'refusal'): void;
  /** Called once, with the last listener that received something, so its conversation can show the note. */
  showReceived(listenerId: VillagerId): void;
}

/**
 * Runs the tellings one after another. Every one ends in a toast: what was shared, the reason it
 * was refused, or the error that was thrown. Nothing is left for the command runner to swallow.
 */
export async function runShareContext(deps: ShareRunDeps, pairs: readonly (readonly [VillagerId, VillagerId])[]): Promise<void> {
  let received: VillagerId | undefined;
  for (const [from, to] of pairs) {
    const teller = deps.nameOf(from) ?? 'A villager';
    const listener = deps.nameOf(to) ?? 'another villager';
    try {
      const reply = await deps.shareContext(from, to);
      if (reply.ok) {
        deps.toast(`${teller} shared their context with ${listener}.`, 'info');
        received = to;
      } else {
        deps.toast(reply.reason, 'refusal');
      }
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      deps.toast(detail ? `Could not share context: ${detail}` : 'Could not share context.', 'refusal');
    }
  }
  if (received !== undefined) deps.showReceived(received);
}
