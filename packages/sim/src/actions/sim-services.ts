import type { SeededRandom } from '../core/random.js';
import type { IntentSource } from '../events.js';
import type { Pathfinder, WorldWalkability } from '../villagers/pathfinder.js';
import type { TaskTarget, Villager } from '../villagers/villager.js';
import type { KindRegistries } from '../world/kinds.js';
import type { LandmarkIndex } from '../world/landmarks.js';
import type { ProtectionPolicy } from '../world/protection.js';
import type { SimClock } from '../world/sim-clock.js';
import type { TileGrid } from '../world/tile-grid.js';
import type { WorldEditor } from '../world/world-editor.js';
import type { ActionDefinition } from './action-types.js';
import type { AnimalSystem } from '../animals/animal-system.js';
import type { ConstructionService } from '../building/construction.js';
import type { PlacementRequest } from '../building/placement-planner.js';
import type { PlacementPreview } from '../world.js';
import type { Stockpile } from '../building/stockpile.js';
import type { WeatherSystem } from '../world/weather.js';

/** The world's parts, as seen by action rules, the validator and the task runner. */
export interface SimServices {
  readonly grid: TileGrid;
  readonly kinds: KindRegistries;
  readonly editor: WorldEditor;
  readonly protection: ProtectionPolicy;
  readonly clock: SimClock;
  readonly rng: SeededRandom;
  readonly walk: WorldWalkability;
  readonly pathfinder: Pathfinder;
  readonly landmarks: LandmarkIndex;
  readonly villagers: ReadonlyMap<string, Villager>;
  readonly construction: ConstructionService;
  readonly weather: WeatherSystem;
  readonly stock: Stockpile;
  readonly animals: AnimalSystem;
  /** Lays a planned piece through sites. Used by the dam action, which is a run rather than one tile. */
  place(request: PlacementRequest): { readonly ok: boolean; readonly reason?: string };
  previewPlacement(request: PlacementRequest): PlacementPreview;
}

/** Everything a condition or effect may look at. */
export interface ActionContext {
  readonly sim: SimServices;
  readonly villager: Villager;
  readonly action: ActionDefinition;
  readonly target: TaskTarget;
  readonly source: IntentSource;
  readonly pendingCart?: boolean;
}
