import type { TilePoint } from './world.js';

/**
 * The map editor's side of the world: what can be placed, and the user's own edits. Everything
 * here is done with the user's authority; the simulation still decides what is allowed and says
 * why not, in its own words.
 */

/** Groups in the palette. `nature` is things placed straight onto the map (trees, rocks); the rest come from the simulation. */
export type PlaceableCategoryName = 'infrastructure' | 'farming' | 'housing' | 'decoration' | 'animals' | 'nature' | 'ground';

/**
 * How a thing is put down:
 * - `single`: one footprint on the tile (a hut, a tree);
 * - `line`: a run. One-tile runs (a road, a fence, a wall) are laid by dragging the pointer, tile by tile (`along`); a dam is still a straight `from`/`to`;
 * - `rectangle`: drag out an area (a farm plot);
 * - `perimeter`: drag out an area and the thing rings it (a wall around a yard);
 * - `water`: on or across water (a bridge spans the water it meets, a dam sits on one tile).
 */
export type PlacementMode = 'single' | 'line' | 'rectangle' | 'perimeter' | 'water';

/** One entry of the palette. */
export interface PlaceableInfo {
  /** The simulation's placeable id (`hut`, `custom:castle_tower`), or a feature kind for nature (`tree`). */
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: PlaceableCategoryName;
  /** The user's own kinds, shown under "My things" whatever category they chose. */
  readonly custom: boolean;
  /** Feature kind a finished piece is; null for things that become ground (a road, a farm plot). */
  readonly feature: string | null;
  /** Ground kind a finished piece becomes; null for things that are features. */
  readonly ground: string | null;
  /** Species a finished piece is, for the animals; null for everything else. */
  readonly animal: string | null;
  /** One piece's footprint in tiles; for a rectangle, its default size. */
  readonly footprint: { readonly w: number; readonly h: number };
  /** The ways it can be placed; the first is the usual one. */
  readonly modes: readonly PlacementMode[];
  /** Materials per piece (per tile of a run, per building, per plot). Empty when free. */
  readonly cost: Readonly<Record<string, number>>;
  /** Work per piece, in seconds, once the materials are there. */
  readonly workSeconds: number;
  /** Appears at once even when villagers are asked to build (a custom decoration); nothing for them to do. */
  readonly instantOnly: boolean;
  /** Nobody can walk through it. */
  readonly blocksMovement: boolean;
  /** Placed straight onto the map by `placeNatural`, with no construction. */
  readonly natural: boolean;
}

/** A kind of ground the simulation knows. The view decides which of them to offer for painting. */
export interface GroundInfo {
  readonly id: string;
  readonly label: string;
  /** Prepared for crops (tilled soil): made by a farm plot, not painted. */
  readonly farmland: boolean;
  /** The theme marks it as not for painting. */
  readonly unpaintable: boolean;
}

/** Everything that can be placed right now, stock and custom, in palette order. */
export interface PlaceableCatalogue {
  readonly placeables: readonly PlaceableInfo[];
  /** Every ground kind, for the palette's Ground group. */
  readonly grounds: readonly GroundInfo[];
}

/**
 * Where something goes. Which fields apply depends on the placement mode: `at` for a single
 * thing (the top-left tile of its footprint, or the water tile for a bridge or dam), `from` and
 * `to` for a straight run (a dam), `along` for a freehand run of one-tile pieces, `at` and `size`
 * for a rectangle, `around` for a ring.
 */
export interface EditorPlacement {
  readonly placeable: string;
  readonly at?: TilePoint;
  readonly from?: TilePoint;
  readonly to?: TilePoint;
  /**
   * Tiles of a freehand run, in the order they were drawn. Each is placed as its own piece, the
   * way a click on that tile would, and tiles that cannot take the piece are skipped. The whole
   * list is one edit.
   */
  readonly along?: readonly TilePoint[];
  readonly size?: { readonly w: number; readonly h: number };
  readonly around?: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
}

/** Whether one tile of a freehand run or area may take the piece. */
export type PlacementTileState = 'allowed' | 'refused';

/** What a placement would do, without doing it. `reason` is the simulation's own words. */
export type PlacementPreviewReply =
  | {
      readonly ok: true;
      /** Every tile it would cover. */
      readonly tiles: readonly TilePoint[];
      /**
       * What would really be built on each of `tiles` (same order): the feature kind, so a wall run
       * shows its gates and a road its bridge pieces; null where it becomes ground (a road tile).
       */
      readonly tileKinds: readonly (string | null)[];
      /**
       * One verdict per tile of `tiles`, for a freehand run (or any preview that mixes allowed and
       * refused tiles). Absent when every tile shares the reply's overall state.
       */
      readonly tileStates?: readonly PlacementTileState[];
      readonly dam?: { readonly axis: 'row' | 'column'; readonly spillway: TilePoint };
      readonly cost: Readonly<Record<string, number>>;
      /** Work in seconds once the materials are there; 0 for things that appear at once. */
      readonly workSeconds: number;
      readonly summary: string;
      readonly advice?: readonly string[];
    }
  | { readonly ok: false; readonly reason: string };

export type PlaceReply =
  | {
      readonly ok: true;
      /** Set when the thing became construction sites; cancel the whole build with it. */
      readonly placementId: string | null;
      readonly tiles: readonly TilePoint[];
      /** "You placed a hut at 12,5" */
      readonly summary: string;
    }
  | { readonly ok: false; readonly reason: string };

export type EditReply = { readonly ok: true; readonly summary: string } | { readonly ok: false; readonly reason: string };

/** What an undo did, or why nothing could be undone. `partial` says what could not be put back, when something could not. */
export type UndoReply =
  | { readonly ok: true; readonly summary: string; readonly partial?: string; readonly remaining: number }
  | { readonly ok: false; readonly reason: string; readonly remaining: number };

/** How many edits can be undone, as the core knows it. */
export interface UndoState {
  readonly depth: number;
  /** What Ctrl+Z would undo next ("the hut you placed"), or null with nothing to undo. */
  readonly next: string | null;
}

/** The map editor as the view reaches it. */
export interface EditorBridge {
  /** Stock and custom things that can be placed, with their nature entries. */
  getPlaceables(): Promise<PlaceableCatalogue>;
  /** Pushed when custom kinds are registered, updated or removed. Returns an unsubscribe function. */
  onPlaceablesChanged(listener: (catalogue: PlaceableCatalogue) => void): () => void;
  /** Works out a placement (tiles, cost) without building anything. */
  previewPlacement(request: EditorPlacement): Promise<PlacementPreviewReply>;
  /** Places it as the world's mode says: at once in creative, as construction sites villagers build in survival. */
  placeThing(request: EditorPlacement): Promise<PlaceReply>;
  /** Puts a tree, rock, bush or flowers straight on a tile (a natural feature never needs building). */
  placeNatural(kind: string, at: TilePoint, variant?: number): Promise<PlaceReply>;
  /** Cancels a construction site by its feature id, or every site of one placement by its placement id. */
  cancelPlacement(id: string): Promise<EditReply>;
  /** Whether a feature (any tile of it) could move so its top-left tile is `to`, and why not. */
  previewMove(from: TilePoint, to: TilePoint): Promise<EditReply>;
  /** Moves a feature with its whole footprint; `from` is any tile of it, `to` the new top-left tile. */
  moveFeature(from: TilePoint, to: TilePoint): Promise<EditReply>;
  /** Removes whatever stands on the tile; a construction site is cancelled and its materials returned. */
  removeFeature(at: TilePoint): Promise<EditReply>;
  /** Takes an animal out of the world. */
  removeAnimal(animalId: string): Promise<EditReply>;
  /** Finishes construction at once, materials and work included: one placement, or every open site. Creative only. */
  finishNow(placementId?: string): Promise<EditReply>;
  /** Undoes the last place, move or remove, as far as the simulation allows. */
  undoEdit(): Promise<UndoReply>;
  getUndoState(): Promise<UndoState>;
  /** Whether this ground could be painted on the tile, by the simulation's own dry run, with its reason when not. */
  previewGround(ground: string, at: TilePoint): Promise<EditReply>;
  /**
   * Paints tiles with a ground, each as the simulation allows (the refused ones are skipped). One
   * stroke is one undo step: the first call of a stroke has `continuing` false, the rest true.
   * It is refused only when nothing at all could be painted, with the first reason.
   */
  paintGround(ground: string, tiles: readonly TilePoint[], continuing: boolean): Promise<EditReply>;
}
