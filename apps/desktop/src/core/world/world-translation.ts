import type {
  ActionPlay,
  AnimalState,
  MovementPlan,
  TaskInfo,
  TimedStep,
  WorldAnimal,
  WorldChange,
  WorldFeature,
  WorldSite,
  WorldView,
  WorldVillager,
  VillagerCargo,
  ResourceCounts,
} from '@agentverse/protocol';
import { bagLevel, CART_LIMIT, type AnimalView, type FeatureView, type Movement, type SimEvent, type VillagerView, type World } from '@agentverse/sim';

/**
 * Translates between the simulation's own types and the protocol the view reads. Pure: nothing
 * here keeps state, so the same world always gives the same view and the same events the same
 * changes. Kept apart from the service so the mapping is tested without timers or storage.
 */

/**
 * How far along a site is, in whole percent (0 to 1). Materials delivered are the first half and
 * work the second; a site that needs no materials (a road) is all work.
 */
export function siteProgress(site: { readonly needs: Readonly<Record<string, number>>; readonly delivered: Readonly<Record<string, number>>; readonly workLeftMs: number; readonly workTotalMs: number }): number {
  const work = site.workTotalMs <= 0 ? 1 : 1 - site.workLeftMs / site.workTotalMs;
  const needed = Object.values(site.needs).reduce((a, b) => a + b, 0);
  if (needed <= 0) return Math.round(Math.max(0, Math.min(1, work)) * 100) / 100;
  const have = Object.entries(site.needs).reduce((a, [item, n]) => a + Math.min(n, site.delivered[item] ?? 0), 0);
  return Math.round(Math.max(0, Math.min(1, 0.5 * (have / needed) + 0.5 * work)) * 100) / 100;
}

/** A feature as the view needs it; footprint and site are left out when they say nothing. `status` names the materials a site still needs. */
export function toFeature(feature: FeatureView, status: string | null = null): WorldFeature {
  const site: WorldSite | undefined = feature.site
    ? {
        feature: 'feature' in feature.site.becomes ? feature.site.becomes.feature : null,
        progress: siteProgress(feature.site),
        placementId: feature.site.placementId,
        ...(status !== null ? { status } : {}),
      }
    : undefined;
  return {
    id: feature.id,
    ...(feature.cartLoad === undefined ? {} : { cartFrame: cartFrame(feature.cartLoad) }),
    kind: feature.kind,
    x: feature.x,
    y: feature.y,
    ...(feature.variant !== undefined ? { variant: feature.variant } : {}),
    ...(feature.w > 1 ? { w: feature.w } : {}),
    ...(feature.h > 1 ? { h: feature.h } : {}),
    ...(site ? { site } : {}),
    ...(feature.kind === 'dam' && feature.dam !== undefined ? { dam: { spillway: feature.dam.spillway, axis: feature.dam.axis }, damGroup: feature.dam.group } : {}),
  };
}

export function worldResourceCounts(world: World): ResourceCounts {
  const stores = world.storehouses();
  if (stores.length === 0) return world.resources();
  const stored: Record<string, number> = {};
  for (const { stock } of stores) {
    for (const [item, count] of Object.entries(stock)) stored[item] = (stored[item] ?? 0) + count;
  }
  return { ...world.resources(), stored };
}

export function villagerCargo(world: World, view: VillagerView): VillagerCargo {
  const bag = bagLevel(view.inventory, world.kinds);
  const cart = view.cart;
  return cart === undefined ? { bag } : { bag, cart: { id: cart.id, frame: cartFrame(cart.cartLoad ?? {}), at: { x: cart.x, y: cart.y } } };
}

function cartFrame(load: Readonly<Record<string, number>>): number {
  const wood = load.wood ?? 0;
  const stone = load.stone ?? 0;
  const full = wood + stone >= CART_LIMIT;
  if (wood + stone === 0) return 0;
  return (wood >= stone ? 1 : 3) + Number(full);
}

/** Everything the view needs to draw the world from scratch. */
export function buildWorldView(world: World, centre: { x: number; y: number }): WorldView {
  const map = world.map;
  const ground: string[] = [];
  const water: number[] = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      ground.push(map.groundAt(x, y));
      water.push(map.waterAt(x, y));
    }
  }
  return {
    seed: String(world.seed),
    width: map.width,
    height: map.height,
    timeMs: world.timeMs,
    dayPhase: world.clock.phase,
    timeOfDayHeld: world.clock.heldPhase !== undefined,
    weather: world.weather.kind,
    weatherHeld: world.weather.held !== undefined,
    ground,
    water,
    features: features(world),
    villagers: worldVillagers(world),
    animals: worldAnimals(world),
    featureKinds: world.kinds.features.all().map((kind) => ({ id: kind.id, label: kind.label, tags: [...kind.tags], blocksMovement: kind.blocksMovement })),
    centre: { x: centre.x, y: centre.y },
    mode: world.mode,
    resources: worldResourceCounts(world),
  };
}

function features(world: World): WorldFeature[] {
  const statuses = world.siteStatuses();
  return world.features().map((f) => toFeature(f, statuses.get(f.id) ?? null));
}

/**
 * Status changes between two readings of the sites' statuses: a change for each site whose
 * status appeared, changed or cleared. Sites that are gone simply drop out.
 */
export function statusChanges(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, exists: (featureId: string) => boolean): WorldChange[] {
  const out: WorldChange[] = [];
  for (const [featureId, status] of after) if (before.get(featureId) !== status) out.push({ type: 'site-status', featureId, status });
  for (const featureId of before.keys()) if (!after.has(featureId) && exists(featureId)) out.push({ type: 'site-status', featureId, status: null });
  return out;
}

/** The rest of a walk as timed steps, from where the walker stands. */
function movementPlanOf(m: Movement, from: { readonly x: number; readonly y: number }): MovementPlan {
  const steps: TimedStep[] = [];
  let at = m.stepStartMs;
  for (let i = m.index; i < m.path.length; i++) {
    at += m.stepDurations[i] ?? 0;
    const p = m.path[i];
    if (p) steps.push({ x: p.x, y: p.y, atMs: at });
  }
  return { startMs: m.stepStartMs, from: { x: from.x, y: from.y }, steps };
}

/**
 * Animals with the walk they are in the middle of. As with villagers, the public view only says
 * which tile is next, so the timed path comes from the snapshot state.
 */
export function worldAnimals(world: World): WorldAnimal[] {
  const states = new Map(world.snapshot().animals.map((state) => [state.id, state]));
  const now = world.timeMs;
  return world.animals().map((view) => {
    const state = states.get(view.id);
    // How long ago the state began is not kept; a view loaded now times its poses from now.
    return { ...animalOf(view, state?.movement ? movementPlanOf(state.movement, state) : null), sinceMs: now };
  });
}

/** An animal as the view needs it. `sinceMs` is when its state began, which only the events know. */
export function animalOf(view: AnimalView, movement: MovementPlan | null, sinceMs = 0): WorldAnimal {
  return { id: view.id, species: view.species, x: view.x, y: view.y, facing: view.facing, movement, state: view.state as AnimalState, sinceMs, held: view.held };
}

/**
 * Villagers with the walk and action they are in the middle of. The public views only say which
 * tile is next, so the remaining path and timings come from the snapshot state, which holds them
 * exactly as planned.
 */
export function worldVillagers(world: World): WorldVillager[] {
  const states = new Map(world.snapshot().villagers.map((state) => [state.id, state]));
  return world.villagers().map((view) => {
    const state = states.get(view.id);
    let movement: MovementPlan | null = null;
    let action: ActionPlay | null = null;
    if (state?.movement) movement = movementPlanOf(state.movement, state);
    const task = state?.task;
    if (task && task.phase === 'performing' && task.performEndsAtMs !== null) {
      const definition = world.catalog.get(task.actionId);
      if (definition) {
        action = {
          actionId: task.actionId,
          animation: definition.animation,
          startMs: task.performStartedAtMs ?? task.performEndsAtMs - definition.durationMs,
          durationMs: task.performStartedAtMs === undefined ? definition.durationMs : task.performEndsAtMs - task.performStartedAtMs,
          facing: task.actionId === 'sit_bench' ? 's' : view.facing,
          ...(task.target.seat !== undefined ? { seat: task.target.seat } : {}),
          target: task.target.focus ? { x: task.target.focus.x, y: task.target.focus.y } : null,
        };
      }
    }
    return {
      id: view.id,
      cargo: villagerCargo(world, view),
      name: view.name,
      x: view.x,
      y: view.y,
      facing: view.facing,
      movement,
      action,
      task: view.task ? { actionId: view.task.actionId, source: view.task.source } : null,
      // A held villager's view reports the hand as its lock; the flag says which it is.
      held: view.activity === HELD_ACTIVITY,
      busy: view.busy !== null && view.activity !== HELD_ACTIVITY,
    };
  });
}

/**
 * The view-facing changes one simulation event implies. `lookup` supplies a full villager for
 * `villagerAdded`, whose event carries only the name and position.
 */
export function translateEvent(
  event: SimEvent,
  lookup: (villagerId: string) => WorldVillager | undefined,
  /** A site's feature, for the materials it needs, which progress events do not carry. */
  siteOf: (featureId: string) => FeatureView | undefined = () => undefined,
  /** A full animal for `animalAdded`, whose event carries only the species and position. */
  animalLookup: (animalId: string) => WorldAnimal | undefined = () => undefined,
): WorldChange[] {
  switch (event.type) {
    case 'intentAccepted':
      return [{ type: 'task', villagerId: event.villagerId, task: taskInfo(event.actionId, event.source) }];
    case 'movementPlanned':
      return [
        {
          type: 'movement',
          villagerId: event.villagerId,
          plan: { startMs: event.timeMs, from: { x: event.from.x, y: event.from.y }, steps: event.steps.map((s) => ({ x: s.x, y: s.y, atMs: s.atMs })) },
        },
      ];
    case 'movementStopped':
      return [{ type: 'stopped', villagerId: event.villagerId, at: { x: event.at.x, y: event.at.y }, atMs: event.timeMs }];
    case 'actionStarted':
      return [
        {
          type: 'action-started',
          villagerId: event.villagerId,
          action: {
            actionId: event.actionId,
            animation: event.animation,
            startMs: event.timeMs,
            durationMs: event.durationMs,
            facing: event.facing,
            ...(event.seat !== undefined ? { seat: event.seat } : {}),
            target: event.target ? { x: event.target.x, y: event.target.y } : null,
          },
        },
      ];
    case 'actionFinished':
      return [
        { type: 'action-ended', villagerId: event.villagerId, actionId: event.actionId, outcome: 'finished', text: event.summary },
        { type: 'task', villagerId: event.villagerId, task: null },
      ];
    case 'taskEnded':
      return [
        { type: 'action-ended', villagerId: event.villagerId, actionId: event.actionId, outcome: event.outcome, text: event.reason },
        { type: 'task', villagerId: event.villagerId, task: null },
      ];
    case 'featureChanged':
      return [{ type: 'feature', x: event.x, y: event.y, feature: event.after ? toFeature(event.after) : null }];
    case 'groundChanged':
      return [{ type: 'ground', x: event.x, y: event.y, ground: event.ground }];
    case 'waterChanged':
      return event.changes.length === 0 ? [] : [{ type: 'water', tiles: event.changes.map((c) => ({ x: c.x, y: c.y, depth: c.to })) }];
    case 'villagerAdded': {
      const villager = lookup(event.villagerId);
      return villager ? [{ type: 'villager-added', villager }] : [];
    }
    case 'villagerRemoved':
      return [{ type: 'villager-removed', villagerId: event.villagerId }];
    case 'villagerBusyChanged':
      return [{ type: 'busy', villagerId: event.villagerId, busy: event.busy }];
    case 'dayPhaseHoldChanged':
      return [{ type: 'time-of-day-hold', held: event.held }];
    case 'dayPhaseChanged':
      return [{ type: 'day-phase', phase: event.phase, day: event.day }];
    case 'villagerHeld':
      return [{ type: 'held', villagerId: event.villagerId, held: event.held }];
    case 'villagerPlaced':
      return [{ type: 'placed', villagerId: event.villagerId, at: { x: event.at.x, y: event.at.y }, nearby: [...event.nearby] }];
    case 'villagerRenamed':
      return [{ type: 'renamed', villagerId: event.villagerId, name: event.name }];
    case 'featureMoved':
      return [{ type: 'feature-moved', from: { x: event.from.x, y: event.from.y }, feature: toFeature(event.feature) }];
    case 'siteProgress': {
      const site = siteOf(event.featureId)?.site;
      return site ? [{ type: 'site-progress', featureId: event.featureId, progress: siteProgress({ needs: site.needs, delivered: event.delivered, workLeftMs: event.workLeftMs, workTotalMs: event.workTotalMs }) }] : [];
    }
    case 'villagerDisplaced':
      return [{ type: 'displaced', villagerId: event.villagerId, to: { x: event.to.x, y: event.to.y } }];
    case 'weatherChanged':
      return event.from === event.to ? [] : [{ type: 'weather', weather: event.to }];
    case 'weatherHoldChanged':
      return [{ type: 'weather-hold', held: event.held }];
    case 'animalAdded': {
      const animal = animalLookup(event.animalId);
      return animal ? [{ type: 'animal-added', animal: { ...animal, sinceMs: event.timeMs } }] : [];
    }
    case 'animalRemoved':
      return [{ type: 'animal-removed', animalId: event.animalId }];
    case 'animalMovementPlanned':
      return [{ type: 'animal-movement', animalId: event.animalId, plan: { startMs: event.timeMs, from: { x: event.from.x, y: event.from.y }, steps: event.steps.map((s) => ({ x: s.x, y: s.y, atMs: s.atMs })) } }];
    case 'animalStateChanged':
      return [{ type: 'animal-state', animalId: event.animalId, state: event.state, at: { x: event.at.x, y: event.at.y }, facing: event.facing, atMs: event.timeMs }];
    case 'animalDisplaced':
      return [{ type: 'animal-displaced', animalId: event.animalId, to: { x: event.to.x, y: event.to.y } }];
    case 'animalHeld':
      return [{ type: 'animal-held', animalId: event.animalId, held: event.held, at: { x: event.at.x, y: event.at.y } }];
    case 'animalPlaced':
      return [{ type: 'animal-placed', animalId: event.animalId, at: { x: event.at.x, y: event.at.y } }];
    case 'gameModeChanged':
      return [{ type: 'mode', mode: event.mode }];
    // Nothing to draw: sites and their ground arrive as feature and ground changes, and the rest is for logs.
    case 'intentRejected':
    case 'zoneChanged':
    case 'placementAccepted':
    case 'placementRejected':
    case 'siteCompleted':
    case 'siteCancelled':
    case 'customKindChanged':
    // What a storehouse holds is not drawn; the resource totals are compared after each tick instead.
    case 'mapChanged':
    case 'stockChanged':
      return [];
  }
}

/** What the simulation reports as a held villager's activity. */
const HELD_ACTIVITY = 'held by the user';

function taskInfo(actionId: string, source: TaskInfo['source']): TaskInfo {
  return { actionId, source };
}
