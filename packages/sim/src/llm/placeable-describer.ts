import type { PlaceableCatalog, PlaceableDefinition } from '../building/placeables.js';
import { sitingSentence } from '../building/siting.js';
import { MAX_SPAN } from '../building/placement-planner.js';
import type { JsonSchema, JsonValue } from './action-describer.js';

/** One placeable as the orchestrator sees it. */
export interface PlaceableSummary {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  /** Siting sentences, constraints first. */
  readonly siting?: readonly string[];
  /** Request forms it takes: "near | at", "from-to | around". */
  readonly where: string;
  /** "2x2"; for lines and rings, per tile. */
  readonly size: string;
  readonly cost?: Readonly<Record<string, number>>;
  /** Work per piece once the materials are there. */
  readonly workSeconds: number;
  readonly instant?: true;
  readonly custom?: true;
}

export interface PlaceableDescription {
  readonly placeables: readonly PlaceableSummary[];
  /** Custom kinds that exist but were left out to keep the prompt short. */
  readonly moreCustom: number;
  /** One paragraph on how placing works, for the system prompt. */
  readonly help: string;
  /** Schema for one placement: `{place, near}` | `{place, at}` | `{place, from, to}` | `{place, around}`. */
  readonly placementSchema: JsonSchema;
}

export interface PlaceableScope {
  readonly maxCustom: number;
  readonly landmarkIds: readonly string[];
  readonly villagerIds: readonly string[];
  readonly width: number;
  readonly height: number;
}

/**
 * The placeable catalogue for a model, and a schema in which every choice is a short list: the
 * kind, and a landmark or villager id for where. Only `at` takes coordinates.
 */
export class PlaceableDescriber {
  private readonly catalog: PlaceableCatalog;

  constructor(catalog: PlaceableCatalog) {
    this.catalog = catalog;
  }

  describe(scope: PlaceableScope): PlaceableDescription {
    const { listed, moreCustom } = this.catalog.forOrchestrator(scope.maxCustom);
    return {
      placeables: listed.map((p) => this.summarise(p)),
      moreCustom,
      help:
        'You choose WHAT to place and roughly WHERE; the world finds the exact tiles, checks them, and makes construction sites. ' +
        `Forms: {"place":k,"near":place} (a nearby spot guided by siting rules), {"place":k,"at":{"x":..,"y":..}}, {"place":k,"from":place,"to":place} (roads, walls, fences follow a route), {"place":k,"around":place} (walls, fences ring it). ` +
        `Roads get bridges where they cross water (up to ${MAX_SPAN} tiles); walls and fences get gates so nobody is shut in. ` +
        'Idle villagers gather the materials and build sites on their own; you do not need to send them.',
      placementSchema: this.schema(listed, scope),
    };
  }

  private summarise(p: PlaceableDefinition): PlaceableSummary {
    const where = p.forms.map((f) => (f === 'from_to' ? 'from-to' : f)).join(' | ');
    const line = p.shapes.includes('line') || p.shapes.includes('perimeter') || p.shapes.includes('on_water');
    const size = line && p.footprint.w === 1 && p.footprint.h === 1 ? 'per tile' : `${p.footprint.w}x${p.footprint.h}`;
    return {
      id: p.id,
      title: p.title,
      description: p.description,
      siting: [...p.siting.filter((r) => r.strength === 'constraint'), ...p.siting.filter((r) => r.strength === 'recommendation' && r.quiet !== true)].map((r) => sitingSentence(p.title, r)),
      category: p.category,
      where,
      size,
      workSeconds: Math.round(p.workMs / 1000),
      ...(Object.keys(p.cost).length > 0 ? { cost: p.cost } : {}),
      ...(p.instant ? { instant: true as const } : {}),
      ...(p.custom ? { custom: true as const } : {}),
    };
  }

  private schema(listed: readonly PlaceableDefinition[], scope: PlaceableScope): JsonSchema {
    const closed = (props: { [key: string]: JsonValue }, required: string[]): JsonSchema => ({ type: 'object', additionalProperties: false, required, properties: props });
    const kinds: JsonValue = { enum: listed.map((p) => p.id) };
    const places = [...scope.landmarkIds, ...scope.villagerIds];
    const place: JsonValue = places.length > 0 ? { enum: places } : { type: 'string' };
    const areas: JsonValue = scope.landmarkIds.length > 0 ? { enum: [...scope.landmarkIds] } : { type: 'string' };
    const tile: JsonValue = closed(
      {
        x: { type: 'integer', minimum: 0, maximum: scope.width - 1 },
        y: { type: 'integer', minimum: 0, maximum: scope.height - 1 },
      },
      ['x', 'y'],
    );
    return {
      anyOf: [
        closed({ place: kinds, near: place }, ['place', 'near']),
        closed({ place: kinds, at: tile }, ['place', 'at']),
        closed({ place: kinds, from: place, to: place }, ['place', 'from', 'to']),
        closed({ place: kinds, around: areas }, ['place', 'around']),
      ],
    };
  }
}
