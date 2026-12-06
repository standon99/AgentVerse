import { World, type PlacementRequest } from '@agent-village/sim';

/**
 * A built-up village for the browser preview (`?scenario=town`), made only with the simulation's
 * own calls: placements the world turns into construction sites, finished at once with
 * `completeConstructionNow`, crops put in by the user's hand, and one hut left half built.
 * Positions are offsets from the village centre and are searched outwards when taken, so any seed
 * gives a town; what it can build depends on the map (a bridge only where a road meets water).
 */

type Placement = Omit<PlacementRequest, 'source'>;
interface Spot {
  readonly x: number;
  readonly y: number;
}

/** Builds the town in `world`, and returns the world to use (restored from a snapshot with the hut part built). */
export function buildTown(world: World): World {
  const { x: cx, y: cy } = world.snapshot().start;
  const at = (dx: number, dy: number): Spot => ({ x: cx + dx, y: cy + dy });
  const place = (request: Placement): boolean => world.place({ ...request, source: 'user' }).accepted;
  /** Tries the wanted tile, then tiles in growing rings around it, until the world accepts one. */
  const placeAround = (placeable: string, wanted: Spot, reach = 4, extra: Partial<Placement> = {}): Spot | undefined => {
    for (let r = 0; r <= reach; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const spot = { x: wanted.x + dx, y: wanted.y + dy };
          if (place({ placeable, at: spot, ...extra })) return spot;
        }
      }
    }
    return undefined;
  };

  // The streets first, so that they cross the water (the world adds the bridges) and everything
  // else is placed around them: a main street across the village and a lane running south.
  place({ placeable: 'road', from: at(-16, 1), to: at(16, 1) });
  place({ placeable: 'road', from: at(0, -4), to: at(0, 13) });
  place({ placeable: 'road', from: at(-10, 8), to: at(6, 8) });

  placeAround('town_hall', at(-2, -8), 3);
  for (const dx of [-12, -8, 6, 10]) placeAround('hut', at(dx, -4), 3);
  placeAround('storehouse', at(13, -5), 3);
  placeAround('well', at(3, 3), 2);
  placeAround('market_stall', at(-4, 3), 2);
  placeAround('market_stall', at(6, 3), 2);
  for (const dx of [-6, -2, 2, 6]) placeAround('lamp_post', at(dx, -1), 1);

  // A fenced farm to the north-east and a walled one to the south-west, each with its gate.
  const field = placeAround('farm_plot', at(9, -9), 5, { size: { w: 6, h: 4 } });
  if (field) place({ placeable: 'fence', around: { x0: field.x - 1, y0: field.y - 1, x1: field.x + 6, y1: field.y + 4 } });
  const yard = placeAround('farm_plot', at(-11, 4), 5, { size: { w: 4, h: 3 } });
  if (yard) place({ placeable: 'wall', around: { x0: yard.x - 1, y0: yard.y - 1, x1: yard.x + 4, y1: yard.y + 3 } });

  world.completeConstructionNow();

  // Sow both fields in rows of different ages, as a week of farming would leave them.
  const stages = ['crop_seedling', 'crop_growing', 'crop_ripe'] as const;
  for (const [plot, w, h] of [[field, 6, 4], [yard, 4, 3]] as const) {
    if (!plot) continue;
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        if (world.map.groundAt(plot.x + dx, plot.y + dy) !== 'tilled_soil' || world.map.featureAt(plot.x + dx, plot.y + dy)) continue;
        world.applyUserEdit({ type: 'placeFeature', x: plot.x + dx, y: plot.y + dy, kind: stages[(dx + dy * 2) % 3] ?? 'crop_ripe' });
      }
    }
  }

  // One building site in progress: a hut, materials all in and the work well under way.
  const site = placeAround('hut', at(-16, -8), 6);
  return site ? withSiteProgress(world, 0.45) : world;
}

/**
 * Sets every open site to have its materials and `done` of its work finished. The snapshot is
 * the only way into a world's state, so the world is restored from an edited one.
 */
function withSiteProgress(world: World, done: number): World {
  const snapshot = world.snapshot();
  const edited = {
    ...snapshot,
    features: snapshot.features.map((f) =>
      f.site
        ? { ...f, site: { ...f.site, delivered: { ...f.site.needs }, workLeftMs: Math.round(f.site.workTotalMs * (1 - done)) } }
        : f,
    ),
  };
  return World.restore(JSON.parse(JSON.stringify(edited)));
}
