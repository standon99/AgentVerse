import type { DirectorWorld } from './director-world.js';

/** Tracks outstanding director work by villager and construction placement. */
export class PlanWork {
  /** Director tasks still running, villager id to action id. */
  readonly running = new Map<string, string>();
  /** Maps each unfinished placement to its outstanding sites. */
  readonly placements = new Map<string, Set<string>>();

  /** Reports whether any task or construction remains. */
  get pending(): boolean {
    return this.running.size + this.placements.size > 0;
  }

  /** Removes a tracked site or its whole placement when finished, and reports whether it was tracked. */
  endSite(placement: string, site: string, done: boolean): boolean {
    const sites = this.placements.get(placement);
    if (!sites || (!sites.delete(site) && !done)) return false;
    if (done || sites.size === 0) this.placements.delete(placement);
    return true;
  }

  /** Rebuilds tracking from the world and reports whether previously tracked work ended. */
  reconcile(world: DirectorWorld): boolean {
    const previousTasks = [...this.running];
    const previousSites = [...this.placements].flatMap(([placement, sites]) => [...sites].map((site) => [placement, site] as const));
    this.running.clear();
    this.placements.clear();
    for (const villager of world.villagers()) {
      if (villager.task?.source === 'director' && villager.busy === null) this.running.set(villager.id, villager.task.actionId);
    }
    for (const feature of world.sites()) {
      if (feature.placedBy !== 'director' || !feature.site) continue;
      const id = feature.site.placementId;
      const sites = this.placements.get(id) ?? new Set<string>();
      sites.add(feature.id);
      this.placements.set(id, sites);
    }
    return previousTasks.some(([id, action]) => this.running.get(id) !== action) ||
      previousSites.some(([id, site]) => !this.placements.get(id)?.has(site));
  }
}
