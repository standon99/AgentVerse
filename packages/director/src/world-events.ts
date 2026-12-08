import type { SimEvent } from '@agentverse/sim';
import type { PlanWork } from './plan-work.js';

/** Connects world events to the director's scheduling and prompt feedback. */
interface WorldEventFeedback {
  /** Makes the next regular look reconsider the world. */
  markDirty(): void;
  /** Also renews the allowance for retries. */
  changed(): void;
  /** Adds a result to the next prompt. */
  remember(summary: string): void;
  /** Increments a counter on standing instructions. */
  count(key: string): void;
  /** Clears stale refusals for a villager or for everyone. */
  forgetRefusals(villagerId: string | null): void;
  /** Updates timing after director work advances. */
  progressed(): void;
  /** Updates timing after an instant placement is built. */
  instantPlacement(): void;
  /** Removes a tracked site and records whether it completed. */
  siteEnded(placement: string, site: string, done?: boolean, completed?: boolean): void;
}

/** Updates the director's tracked work and prompt feedback in response to a world event. */
export function handleWorldEvent(e: SimEvent, work: PlanWork, feedback: WorldEventFeedback): void {
  switch (e.type) {
    case 'actionFinished':
      if (e.source !== 'director') return;
      feedback.forgetRefusals(e.villagerId);
      feedback.remember(e.summary);
      feedback.count(e.actionId);
      work.running.delete(e.villagerId);
      feedback.progressed();
      return;
    case 'taskEnded':
      if (work.running.get(e.villagerId) !== e.actionId) return;
      work.running.delete(e.villagerId);
      feedback.forgetRefusals(e.villagerId);
      feedback.remember(`${e.villagerId}'s ${e.actionId} ${e.outcome}: ${e.reason}`);
      feedback.progressed();
      return;
    case 'villagerRemoved':
    case 'villagerBusyChanged':
      feedback.forgetRefusals(e.villagerId);
      feedback.changed();
      if ((e.type === 'villagerRemoved' || e.busy) && work.running.delete(e.villagerId)) feedback.progressed();
      return;
    case 'villagerAdded':
    case 'dayPhaseChanged':
    case 'weatherChanged':
      feedback.changed();
      return;
    case 'placementAccepted':
      if (e.source !== 'director') {
        feedback.markDirty();
        return;
      }
      feedback.count(`place:${e.placeable}`);
      if (e.siteIds.length > 0) work.placements.set(e.placementId, new Set(e.siteIds));
      // Things that appear at once (animals, hay bales) are built the moment they are placed.
      if (e.siteIds.length === 0) {
        feedback.count(`built:${e.placeable}`);
        feedback.changed();
        feedback.instantPlacement();
      }
      return;
    case 'siteCompleted':
      if (e.placedBy !== 'director') return;
      // A placement of the director's is fully built: count it, and move a standing goal on.
      if (e.placementDone) {
        feedback.count(`built:${e.partOf}`);
        feedback.remember(`${e.partOf.replace(/_/g, ' ')} finished at ${e.at.x},${e.at.y}`);
      }
      feedback.siteEnded(e.placementId, e.featureId, e.placementDone, true);
      return;
    case 'siteCancelled':
      feedback.siteEnded(e.placementId, e.featureId);
      return;
    case 'zoneChanged':
      feedback.forgetRefusals(null);
      feedback.markDirty();
      return;
    case 'featureMoved':
    case 'customKindChanged':
      feedback.forgetRefusals(null);
      feedback.markDirty();
      return;
    case 'featureChanged':
      if (e.by === 'user' && e.before?.site && !e.after?.site) feedback.siteEnded(e.before.site.placementId, e.before.id);
      if (e.by !== 'user') return;
      feedback.forgetRefusals(null);
      feedback.markDirty();
      return;
    default:
      return;
  }
}
