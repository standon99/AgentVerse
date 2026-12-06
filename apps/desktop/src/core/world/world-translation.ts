import type {
  ActionPlay,
  MovementPlan,
  TaskInfo,
  TimedStep,
  WorldChange,
  WorldFeature,
  WorldView,
  WorldVillager,
} from '@agent-village/protocol';
import type { FeatureView, SimEvent, World } from '@agent-village/sim';

/**
 * Translates between the simulation's own types and the protocol the view reads. Pure: nothing
 * here keeps state, so the same world always gives the same view and the same events the same
 * changes. Kept apart from the service so the mapping is tested without timers or storage.
 */

export function toFeature(feature: FeatureView): WorldFeature {
  return { id: feature.id, kind: feature.kind, x: feature.x, y: feature.y };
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
    ground,
    water,
    features: world.features().map(toFeature),
    villagers: worldVillagers(world),
    featureKinds: world.kinds.features.all().map((kind) => ({ id: kind.id, label: kind.label, tags: [...kind.tags], blocksMovement: kind.blocksMovement })),
    centre: { x: centre.x, y: centre.y },
  };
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
    if (state?.movement) {
      const m = state.movement;
      const steps: TimedStep[] = [];
      let at = m.stepStartMs;
      for (let i = m.index; i < m.path.length; i++) {
        at += m.stepDurations[i] ?? 0;
        const p = m.path[i];
        if (p) steps.push({ x: p.x, y: p.y, atMs: at });
      }
      movement = { startMs: m.stepStartMs, from: { x: state.x, y: state.y }, steps };
    }
    const task = state?.task;
    if (task && task.phase === 'performing' && task.performEndsAtMs !== null) {
      const definition = world.catalog.get(task.actionId);
      if (definition) {
        action = {
          actionId: task.actionId,
          animation: definition.animation,
          startMs: task.performEndsAtMs - definition.durationMs,
          durationMs: definition.durationMs,
          facing: view.facing,
          target: task.target.focus ? { x: task.target.focus.x, y: task.target.focus.y } : null,
        };
      }
    }
    return {
      id: view.id,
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
export function translateEvent(event: SimEvent, lookup: (villagerId: string) => WorldVillager | undefined): WorldChange[] {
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
    case 'dayPhaseChanged':
      return [{ type: 'day-phase', phase: event.phase, day: event.day }];
    case 'villagerHeld':
      return [{ type: 'held', villagerId: event.villagerId, held: event.held }];
    case 'villagerPlaced':
      return [{ type: 'placed', villagerId: event.villagerId, at: { x: event.at.x, y: event.at.y }, nearby: [...event.nearby] }];
    case 'villagerRenamed':
      return [{ type: 'renamed', villagerId: event.villagerId, name: event.name }];
    case 'intentRejected':
    case 'zoneChanged':
    // Not drawn yet: the town, weather and custom-kind events are for the engineer adding them to the view.
    case 'featureMoved':
    case 'villagerDisplaced':
    case 'placementAccepted':
    case 'placementRejected':
    case 'siteProgress':
    case 'siteCompleted':
    case 'siteCancelled':
    case 'weatherChanged':
    case 'customKindChanged':
      return [];
  }
}

/** What the simulation reports as a held villager's activity. */
const HELD_ACTIVITY = 'held by the user';

function taskInfo(actionId: string, source: TaskInfo['source']): TaskInfo {
  return { actionId, source };
}
