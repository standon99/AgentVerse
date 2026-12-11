import type { AppSnapshot, VillagerActivity, VillagerId } from '@agentverse/protocol';

export interface TilePoint {
  readonly x: number;
  readonly y: number;
}

/** What the link needs from the world. `WorldService` implements it. */
export interface WorldLinkPort {
  setBusy(villagerId: VillagerId, busy: boolean, reason: string): void;
  /** Walks the villager to a tile with the user's authority. */
  sendTo(villagerId: VillagerId, tile: TilePoint): void;
  /** A free spot to stand and work, avoiding the spots in `taken`. */
  workSpot(taken: readonly TilePoint[]): TilePoint;
}

/**
 * Whether a villager in this conversation state is kept out of village life, and the reason the
 * world records. Agent work takes priority over village life: anything but an idle conversation
 * holds the villager (a dormant one sleeps; one that needs the user goes to the user).
 */
export function worldHoldFor(activity: VillagerActivity): { readonly busy: boolean; readonly reason: string } {
  switch (activity) {
    case 'idle':
      return { busy: false, reason: '' };
    case 'working':
      return { busy: true, reason: 'working on a task for the user' };
    case 'waiting-approval':
      return { busy: true, reason: 'waiting for the user to approve something' };
    case 'has-result':
      return { busy: true, reason: 'bringing the user a result' };
    case 'dormant':
      return { busy: true, reason: 'asleep' };
  }
}

/**
 * The `AgentActivityMapper` of the architecture: turns each villager's conversation state into
 * what it does in the world. Agents never touch the simulation themselves; this is the only
 * place their state reaches it.
 *
 * - working: held, and sent to a work spot near the village centre to look busy there;
 * - waiting for approval or with a result: held; the view walks it to the cursor;
 * - dormant: held, asleep where it stands;
 * - idle: released back to village life.
 */
export class AgentWorldLink {
  private readonly activities = new Map<VillagerId, VillagerActivity>();
  private readonly spots = new Map<VillagerId, TilePoint>();

  constructor(private readonly world: WorldLinkPort) {}

  /**
   * The user put a villager down. If its agent is working (or paused on an approval), that tile
   * becomes its work spot until the turn ends, replacing the automatic one. Other states need
   * nothing here: an idle villager resumes village life where it stands, a dormant one sleeps
   * on, and the view keeps one that needs the user where it was put.
   */
  placed(villagerId: VillagerId, at: TilePoint): void {
    const activity = this.activities.get(villagerId);
    if (activity === 'working' || activity === 'waiting-approval') {
      this.spots.set(villagerId, { x: at.x, y: at.y });
    }
  }

  /** Drops work spots on a map that was replaced. */
  mapChanged(): void {
    this.spots.clear();
  }

  /** Applies a new app snapshot; only villagers whose state changed are touched. */
  update(snapshot: AppSnapshot): void {
    // Villagers who left the village are forgotten, along with their work spots.
    const present = new Set(snapshot.villagers.map((v) => v.profile.id));
    for (const id of [...this.activities.keys()]) {
      if (!present.has(id)) {
        this.activities.delete(id);
        this.spots.delete(id);
      }
    }
    for (const view of snapshot.villagers) {
      const id = view.profile.id;
      const previous = this.activities.get(id);
      const activity = view.activity;
      if (previous === activity) {
        continue;
      }
      this.activities.set(id, activity);
      const hold = worldHoldFor(activity);
      this.world.setBusy(id, hold.busy, hold.reason);
      if (activity === 'working') {
        // Also after an approval, when it walks back from the cursor to its spot.
        const spot = this.spots.get(id) ?? this.world.workSpot([...this.spots.values()]);
        this.spots.set(id, spot);
        this.world.sendTo(id, spot);
      } else if (activity !== 'waiting-approval') {
        // Approval is a pause in the work, so the spot is kept for the walk back.
        this.spots.delete(id);
      }
    }
  }
}
