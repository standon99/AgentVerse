import type {
  EditReply,
  EditorPlacement,
  PlaceableCatalogue,
  PlaceableInfo,
  PlaceReply,
  PlacementMode,
  PlacementPreviewReply,
  TilePoint,
  UndoReply,
  UndoState,
} from '@agentverse/protocol';
import { footprintOf, treeAdvice, treeRoomView, type FeatureKind, type FeatureView, type PlaceableDefinition, type PlacementRequest, type SimEvent, type World } from '@agentverse/sim';
import type { WorldService } from './world-service.js';

/** The kinds the palette offers under "nature", in order. Only those the world knows are listed. */
export const NATURE_KINDS: readonly string[] = ['tree', 'young_tree', 'sapling', 'rock', 'bush', 'flowers', 'pebbles'];

/** Placeables the simulation still knows (for old saves and the director) but the palette no longer offers: the mine replaced the quarry. */
export const RETIRED_PLACEABLES: readonly string[] = ['quarry'];

/** How many edits are remembered for undo. */
export const UNDO_LIMIT = 50;

/** One tile's feature before and after an edit, as the edit as a whole changed it. */
interface NetChange {
  readonly x: number;
  readonly y: number;
  readonly before: FeatureView | null;
  readonly after: FeatureView | null;
}

type UndoEntry =
  | {
      readonly kind: 'place';
      readonly label: string;
      /** Open construction this edit started. A freehand run may start several; creative starts none. */
      readonly placementIds: readonly string[];
      readonly changes: readonly NetChange[];
      /** Ground of the tiles before, for things that become ground (a road, a farm plot). */
      readonly ground: readonly { readonly x: number; readonly y: number; readonly before: string }[];
      readonly groundTarget: string | null;
      /** Animals the placement added, taken out again by undo. */
      readonly animals: readonly string[];
    }
  | { readonly kind: 'move'; readonly label: string; readonly featureId: string; readonly back: TilePoint }
  | { readonly kind: 'remove'; readonly label: string; readonly feature: FeatureView }
  /** One paint stroke: every tile it changed, with the ground each had before. Undo gives them all back. */
  | { readonly kind: 'paint'; readonly label: string; readonly ground: string; readonly tiles: { readonly x: number; readonly y: number; readonly before: string }[] }
  /** An animal taken out: undo adds one of the same species where it stood. */
  | { readonly kind: 'remove-animal'; readonly label: string; readonly species: string; readonly at: TilePoint }
  /** Something the simulation has no inverse for: undo says so and moves on. */
  | { readonly kind: 'final'; readonly label: string; readonly why: string };

/**
 * The map editor in the core: what can be placed, previews, and the user's own placing, moving
 * and removing, with the user's authority. It adds nothing to the simulation's rules: a
 * placement is the world's own `place`, a move or removal its own `applyUserEdit`. It keeps the
 * journal that undo reads, because only the core sees what was there before.
 */
export class EditorService {
  private readonly undoStack: UndoEntry[] = [];
  private readonly catalogueListeners = new Set<(catalogue: PlaceableCatalogue) => void>();
  private recording: SimEvent[] | undefined;
  /** The undo step of the paint stroke under way, so the rest of the stroke joins it. */
  private strokeEntry: Extract<UndoEntry, { kind: 'paint' }> | undefined;

  constructor(private readonly worlds: WorldService) {
    worlds.onSimEvent((event) => {
      if (this.recording && (event.type === 'featureChanged' || event.type === 'animalAdded')) this.recording.push(event);
      if (event.type === 'mapChanged') {
        this.undoStack.length = 0;
        this.strokeEntry = undefined;
      }
      if (event.type === 'customKindChanged' || event.type === 'mapChanged') {
        const catalogue = this.catalogue();
        this.catalogueListeners.forEach((listener) => listener(catalogue));
      }
    });
  }

  private get world(): World {
    return this.worlds.world;
  }

  // ---- The catalogue -------------------------------------------------------------------------

  catalogue(): PlaceableCatalogue {
    const world = this.world;
    const stock = world.placeables.all().filter((def) => !RETIRED_PLACEABLES.includes(def.id)).map((def) => describePlaceable(def, world));
    const nature = NATURE_KINDS.flatMap((id) => {
      const kind = world.kinds.features.get(id);
      return kind ? [describeNature(kind)] : [];
    });
    const grounds = world.kinds.ground.all().map((kind) => ({ id: kind.id, label: kind.label, farmland: kind.farmland === true, unpaintable: kind.unpaintable === true }));
    return { placeables: [...stock, ...nature], grounds };
  }

  onPlaceablesChanged(listener: (catalogue: PlaceableCatalogue) => void): () => void {
    this.catalogueListeners.add(listener);
    return () => this.catalogueListeners.delete(listener);
  }

  // ---- Placing -------------------------------------------------------------------------------

  preview(request: EditorPlacement): PlacementPreviewReply {
    if (request.along !== undefined) return this.previewAlong(request.placeable, request.along);
    const natural = this.naturalKind(request.placeable);
    if (natural) {
      if (!request.at) return { ok: false, reason: 'Say which tile.' };
      // The simulation's own dry run of the edit the click would make, not a copy of its rules.
      const dry = this.world.previewUserEdit({ type: 'placeFeature', x: request.at.x, y: request.at.y, kind: natural.id });
      if (!dry.ok) return { ok: false, reason: capitalise(dry.reason) };
      // A tree may go anywhere in the editor, but its crown would hide a road or building: say so.
      const advice = natural.tags.includes('tree') ? treeAdvice(treeRoomView(this.world.map, this.world.kinds), request.at.x, request.at.y) : null;
      return {
        ok: true,
        tiles: [request.at],
        tileKinds: [natural.id],
        cost: {},
        workSeconds: 0,
        summary: `${capitalise(natural.label)} at ${request.at.x},${request.at.y}`,
        ...(advice !== null ? { advice: [advice] } : {}),
      };
    }
    const simRequest = this.toSimRequest(request);
    if (typeof simRequest === 'string') return { ok: false, reason: simRequest };
    const preview = this.world.previewPlacement(simRequest);
    if (!preview.ok) return { ok: false, reason: capitalise(preview.reason) };
    // In creative everything stands at once and costs nothing.
    const creative = this.world.mode === 'creative';
    const instant = creative || this.world.placeables.get(request.placeable)?.instant === true;
    return {
      ok: true,
      tiles: preview.tiles.map(point),
      // What each tile really becomes: the gate in a wall run, the bridge in a road, as the simulation worked it out.
      tileKinds: preview.tileKinds.map((id) => this.featureOfPlaceable(id)),
      ...(preview.dam === undefined ? {} : { dam: preview.dam }),
      cost: creative ? {} : { ...preview.cost },
      workSeconds: instant ? 0 : Math.round(preview.workMs / 1000),
      summary: capitalise(creative ? preview.summary.replace(/; needs .*$/, '; appears at once') : preview.summary),
      advice: preview.advice,
    };
  }

  /**
   * Dry-runs a freehand run tile by tile (the same check placeAlong uses). Allowed tiles keep their
   * cost and kinds; refused ones are marked so the view can outline them red and skip them on release.
   */
  private previewAlong(placeable: string, tiles: readonly TilePoint[]): PlacementPreviewReply {
    if (tiles.length === 0) return { ok: false, reason: 'Say where to put it.' };
    const world = this.world;
    const def = world.placeables.get(placeable);
    if (!def) return { ok: false, reason: capitalise(`there is nothing called "${placeable}" to place`) };
    const creative = world.mode === 'creative';
    const instant = creative || def.instant === true;
    const tileKinds: (string | null)[] = [];
    const tileStates: ('allowed' | 'refused')[] = [];
    const cost: Record<string, number> = {};
    let workSeconds = 0;
    let allowed = 0;
    let firstReason: string | undefined;
    let advice: readonly string[] | undefined;
    for (const tile of tiles) {
      const request = { placeable, from: tile, to: tile, source: 'user' as const };
      const preview = world.previewPlacement(request);
      const exact = preview.ok && preview.tiles.length === 1 && preview.tiles[0]?.x === tile.x && preview.tiles[0]?.y === tile.y;
      if (!exact) {
        tileStates.push('refused');
        tileKinds.push(null);
        firstReason ??= preview.ok ? `${tile.x},${tile.y} cannot take it` : preview.reason;
        continue;
      }
      tileStates.push('allowed');
      tileKinds.push(this.featureOfPlaceable(preview.tileKinds[0] ?? placeable));
      allowed++;
      if (!creative) {
        for (const [item, amount] of Object.entries(preview.cost)) cost[item] = (cost[item] ?? 0) + amount;
        if (!instant) workSeconds += Math.round(preview.workMs / 1000);
      }
      if (preview.advice?.length && !advice) advice = preview.advice;
    }
    if (allowed === 0) return { ok: false, reason: capitalise(firstReason ?? 'nothing there could take it') };
    return {
      ok: true,
      tiles: tiles.map(point),
      tileKinds,
      tileStates,
      cost,
      workSeconds,
      summary: laySummary(allowed, tiles.length - allowed),
      ...(advice !== undefined ? { advice } : {}),
    };
  }

  place(request: EditorPlacement): PlaceReply {
    if (request.along !== undefined) return this.placeAlong(request.placeable, request.along);
    const natural = this.naturalKind(request.placeable);
    if (natural) return request.at ? this.placeNatural(natural.id, request.at) : { ok: false, reason: 'Say which tile.' };
    const simRequest = this.toSimRequest(request);
    if (typeof simRequest === 'string') return { ok: false, reason: simRequest };
    const world = this.world;
    const def = world.placeables.get(request.placeable);
    const planned = world.previewPlacement(simRequest);
    // Ground the placement will change, noted now because the change itself reports no "before".
    const ground = planned.ok ? planned.tiles.map((t) => ({ x: t.x, y: t.y, before: world.map.groundAt(t.x, t.y) })) : [];
    // The world's mode decides: creative stands at once, survival makes sites for villagers.
    const { result, changes, animalsAdded } = this.record(() => world.place(simRequest));
    if (!result.accepted) return { ok: false, reason: capitalise(result.reason) };
    this.worlds.flushNow();
    const built = result.siteIds.length === 0;
    const label = `the ${def?.title.toLowerCase() ?? request.placeable} you placed`;
    this.remember({
      kind: 'place',
      label,
      placementIds: built ? [] : [result.placementId],
      changes,
      ground,
      groundTarget: def && 'ground' in def.becomes ? def.becomes.ground : null,
      animals: animalsAdded,
    });
    return {
      ok: true,
      placementId: built ? null : result.placementId,
      tiles: result.tiles.map(point),
      summary: capitalise(`${built ? 'Built' : 'Placed'} ${result.summary}`),
    };
  }

  /**
   * Lays a freehand run one tile at a time, in order, so each piece joins what is already there
   * the way a click on that tile would. A tile whose own preview is not exactly that tile is
   * skipped. Everything that was laid is one undo step.
   */
  private placeAlong(placeable: string, tiles: readonly TilePoint[]): PlaceReply {
    if (tiles.length === 0) return { ok: false, reason: 'Say where to put it.' };
    const world = this.world;
    const def = world.placeables.get(placeable);
    if (!def) return { ok: false, reason: capitalise(`there is nothing called "${placeable}" to place`) };
    const groundNotes: { x: number; y: number; before: string }[] = [];
    const placementIds: string[] = [];
    const placedTiles: TilePoint[] = [];
    let placed = 0;
    let skipped = 0;
    let firstReason: string | undefined;
    const { changes, animalsAdded } = this.record(() => {
      for (const tile of tiles) {
        const request = { placeable, from: tile, to: tile, source: 'user' as const };
        const preview = world.previewPlacement(request);
        const exact = preview.ok && preview.tiles.length === 1 && preview.tiles[0]?.x === tile.x && preview.tiles[0]?.y === tile.y;
        if (!exact) {
          skipped++;
          firstReason ??= preview.ok ? `${tile.x},${tile.y} cannot take it` : preview.reason;
          continue;
        }
        const before = world.map.inBounds(tile.x, tile.y) ? world.map.groundAt(tile.x, tile.y) : undefined;
        const result = world.place(request);
        if (!result.accepted) {
          skipped++;
          firstReason ??= result.reason;
          continue;
        }
        placed++;
        placedTiles.push(tile);
        if (result.siteIds.length > 0) placementIds.push(result.placementId);
        if (before !== undefined && world.map.groundAt(tile.x, tile.y) !== before) groundNotes.push({ x: tile.x, y: tile.y, before });
      }
    });
    if (placed === 0) return { ok: false, reason: capitalise(firstReason ?? 'nothing there could take it') };
    this.worlds.flushNow();
    this.remember({
      kind: 'place',
      label: `the ${def.title.toLowerCase()} you laid`,
      placementIds,
      changes,
      ground: groundNotes,
      groundTarget: 'ground' in def.becomes ? def.becomes.ground : null,
      animals: animalsAdded,
    });
    return { ok: true, placementId: placementIds[0] ?? null, tiles: placedTiles, summary: laySummary(placed, skipped) };
  }

  placeNatural(kindId: string, at: TilePoint, variant?: number): PlaceReply {
    const kind = this.naturalKind(kindId);
    if (!kind) return { ok: false, reason: 'That cannot be placed on the map by hand.' };
    // The simulation checks the edit itself; its refusal is what the user reads.
    const { result, changes } = this.record(() => this.world.applyUserEdit({ type: 'placeFeature', x: at.x, y: at.y, kind: kind.id, ...(variant !== undefined ? { variant } : {}) }));
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    this.worlds.flushNow();
    this.remember({ kind: 'place', label: `the ${kind.label} you planted`, placementIds: [], changes, ground: [], groundTarget: null, animals: [] });
    return { ok: true, placementId: null, tiles: [at], summary: `${capitalise(kind.label)} placed at ${at.x},${at.y}.` };
  }

  cancelPlacement(id: string): EditReply {
    const result = this.world.cancelPlacement(id, 'user');
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    this.worlds.flushNow();
    this.remember({ kind: 'final', label: 'the construction you cancelled', why: 'A cancelled build cannot be brought back; the materials already delivered went back to the villagers.' });
    return { ok: true, summary: 'Construction cancelled.' };
  }

  finishNow(placementId?: string): EditReply {
    const result = this.world.finishUserConstruction(placementId);
    if (!result.ok) return result;
    this.worlds.flushNow();
    return { ok: true, summary: result.count === 1 ? 'Finished the building at once.' : `Finished ${result.count} pieces at once.` };
  }

  // ---- Painting ground -----------------------------------------------------------------------

  /** The simulation's own dry run of painting this tile, with the reason it would give. */
  previewGround(ground: string, at: TilePoint): EditReply {
    const dry = this.world.previewUserEdit({ type: 'setGround', x: at.x, y: at.y, ground });
    return dry.ok ? { ok: true, summary: 'It can be painted.' } : { ok: false, reason: capitalise(dry.reason) };
  }

  /**
   * Paints tiles, each by the simulation's own `setGround` edit; tiles it refuses are skipped.
   * A stroke is one undo step: the first call of a stroke starts it (`continuing` false) and the
   * calls after it add their tiles to it. Painting is always at once; there is nothing to build.
   */
  paintGround(ground: string, tiles: readonly TilePoint[], continuing: boolean): EditReply {
    const world = this.world;
    if (!continuing) this.strokeEntry = undefined;
    const changed: { x: number; y: number; before: string }[] = [];
    let firstRefusal: string | undefined;
    for (const tile of tiles) {
      const before = world.map.inBounds(tile.x, tile.y) ? world.map.groundAt(tile.x, tile.y) : undefined;
      const result = world.applyUserEdit({ type: 'setGround', x: tile.x, y: tile.y, ground });
      if (!result.ok) {
        firstRefusal ??= result.reason;
        continue;
      }
      // Painting the ground a tile already has is the simulation's silent no-op: nothing to undo.
      if (before !== undefined && before !== ground) changed.push({ x: tile.x, y: tile.y, before });
    }
    const label = world.kinds.ground.get(ground)?.label ?? ground;
    if (changed.length === 0) {
      return firstRefusal !== undefined ? { ok: false, reason: capitalise(firstRefusal) } : { ok: true, summary: `Already ${label}.` };
    }
    this.worlds.flushNow();
    const open = this.strokeEntry;
    if (continuing && open !== undefined && this.undoStack[this.undoStack.length - 1] === open) {
      open.tiles.push(...changed);
    } else {
      const entry = { kind: 'paint' as const, label: `the ${label} you painted`, ground, tiles: changed };
      this.strokeEntry = entry;
      this.remember(entry);
    }
    return { ok: true, summary: `Painted ${changed.length} ${changed.length === 1 ? 'tile' : 'tiles'} of ${label}.` };
  }

  // ---- Moving and removing -------------------------------------------------------------------

  previewMove(from: TilePoint, to: TilePoint): EditReply {
    // The simulation's own dry run of the move, with the reason it would give.
    const dry = this.world.previewUserEdit({ type: 'moveFeature', from, to });
    return dry.ok ? { ok: true, summary: 'It fits there.' } : { ok: false, reason: capitalise(dry.reason) };
  }

  moveFeature(from: TilePoint, to: TilePoint): EditReply {
    const world = this.world;
    const feature = world.map.featureAt(from.x, from.y);
    if (!feature) return { ok: false, reason: `There is nothing to move at ${from.x},${from.y}.` };
    const label = this.labelOf(feature);
    // The map hands out the live feature, which the move changes: note where it stood first.
    const back = { x: feature.x, y: feature.y };
    const result = world.applyUserEdit({ type: 'moveFeature', from, to });
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    this.worlds.flushNow();
    const moved = world.map.featureById(feature.id);
    if (moved && (moved.x !== back.x || moved.y !== back.y)) {
      this.remember({ kind: 'move', label: `the ${label} you moved`, featureId: feature.id, back });
    }
    return { ok: true, summary: `Moved the ${label}.` };
  }

  removeFeature(at: TilePoint): EditReply {
    const world = this.world;
    const feature = world.map.featureAt(at.x, at.y);
    if (!feature) return { ok: false, reason: `There is nothing at ${at.x},${at.y}.` };
    const label = this.labelOf(feature);
    const copy: FeatureView = { ...feature };
    const result = world.applyUserEdit({ type: 'removeFeature', x: at.x, y: at.y });
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    this.worlds.flushNow();
    this.remember({ kind: 'remove', label: `the ${label} you removed`, feature: copy });
    return { ok: true, summary: `Removed the ${label}.` };
  }

  /** Takes an animal out of the world; undo puts one of the same species back where it stood. */
  removeAnimal(animalId: string): EditReply {
    const animal = this.world.animal(animalId);
    if (!animal) return { ok: false, reason: 'There is no such animal.' };
    const result = this.world.applyUserEdit({ type: 'removeAnimal', id: animalId });
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    this.worlds.flushNow();
    const title = this.world.placeables.get(animal.species)?.title.toLowerCase() ?? animal.species;
    this.remember({ kind: 'remove-animal', label: `the ${title} you removed`, species: animal.species, at: { x: animal.x, y: animal.y } });
    return { ok: true, summary: `Removed the ${title}.` };
  }

  // ---- Undo ----------------------------------------------------------------------------------

  undoState(): UndoState {
    const next = this.undoStack[this.undoStack.length - 1];
    return { depth: this.undoStack.length, next: next?.label ?? null };
  }

  /**
   * Undoes the last edit. Placing is undone by removing what it made (cancelling its sites,
   * giving ground back) and putting back whatever it cleared; a move by moving back; a removal by
   * placing the thing again. What the simulation cannot restore is said in `partial`.
   */
  undo(): UndoReply {
    const entry = this.undoStack.pop();
    if (!entry) return { ok: false, reason: 'There is nothing to undo.', remaining: 0 };
    const remaining = (): number => this.undoStack.length;
    switch (entry.kind) {
      case 'final':
        return { ok: false, reason: entry.why, remaining: remaining() };
      case 'move': {
        const feature = this.world.map.featureById(entry.featureId);
        if (!feature) return { ok: false, reason: `Could not move ${entry.label} back: it is gone.`, remaining: remaining() };
        const result = this.world.applyUserEdit({ type: 'moveFeature', from: { x: feature.x, y: feature.y }, to: entry.back });
        this.worlds.flushNow();
        return result.ok
          ? { ok: true, summary: `Moved ${entry.label} back.`, remaining: remaining() }
          : { ok: false, reason: `Could not move ${entry.label} back: ${capitalise(result.reason)}`, remaining: remaining() };
      }
      case 'remove':
        return this.undoRemove(entry, remaining);
      case 'remove-animal': {
        const placed = this.world.place({ placeable: entry.species, at: entry.at, source: 'user' });
        this.worlds.flushNow();
        return placed.accepted
          ? { ok: true, summary: `Put ${entry.label} back.`, remaining: remaining() }
          : { ok: false, reason: `Could not put ${entry.label} back: ${capitalise(placed.reason)}`, remaining: remaining() };
      }
      case 'place':
        return this.undoPlace(entry, remaining);
      case 'paint':
        return this.undoPaint(entry, remaining);
    }
  }

  /** Gives every tile of a stroke its earlier ground back, as the simulation allows; tiles painted again or built over since are left. */
  private undoPaint(entry: Extract<UndoEntry, { kind: 'paint' }>, remaining: () => number): UndoReply {
    const world = this.world;
    let left = 0;
    for (const tile of entry.tiles) {
      if (world.map.groundAt(tile.x, tile.y) !== entry.ground) {
        left++;
        continue;
      }
      if (!world.applyUserEdit({ type: 'setGround', x: tile.x, y: tile.y, ground: tile.before }).ok) left++;
    }
    this.worlds.flushNow();
    const partial = left > 0 ? `${left} ${left === 1 ? 'tile' : 'tiles'} had been changed again or built over and ${left === 1 ? 'was' : 'were'} left.` : undefined;
    return { ok: true, summary: `Undid ${entry.label}.`, ...(partial ? { partial } : {}), remaining: remaining() };
  }

  private undoRemove(entry: Extract<UndoEntry, { kind: 'remove' }>, remaining: () => number): UndoReply {
    const { feature } = entry;
    const world = this.world;
    if (feature.site) {
      // A removed site comes back as a fresh one: its delivered materials and work are not restored.
      const placed = world.place({ placeable: feature.site.placeable, at: { x: feature.x, y: feature.y }, source: 'user' });
      this.worlds.flushNow();
      return placed.accepted
        ? { ok: true, summary: placed.siteIds.length > 0 ? `Put ${entry.label} back as a new site.` : `Rebuilt ${entry.label}.`, ...(placed.siteIds.length > 0 ? { partial: 'Its progress starts over.' } : {}), remaining: remaining() }
        : { ok: false, reason: `Could not put ${entry.label} back: ${capitalise(placed.reason)}`, remaining: remaining() };
    }
    const result = world.applyUserEdit({ type: 'placeFeature', x: feature.x, y: feature.y, kind: feature.kind });
    this.worlds.flushNow();
    return result.ok
      ? { ok: true, summary: `Put ${entry.label} back.`, ...(growsOrWears(world, feature.kind) ? { partial: 'It is as new: its age and what was harvested from it are not restored.' } : {}), remaining: remaining() }
      : { ok: false, reason: `Could not put ${entry.label} back: ${capitalise(result.reason)}`, remaining: remaining() };
  }

  private undoPlace(entry: Extract<UndoEntry, { kind: 'place' }>, remaining: () => number): UndoReply {
    const world = this.world;
    const problems: string[] = [];
    for (const id of entry.animals) world.applyUserEdit({ type: 'removeAnimal', id });
    // Open sites go first, so their materials go back to the villagers.
    for (const id of entry.placementIds) {
      if (world.sites().some((s) => s.site?.placementId === id)) world.cancelPlacement(id, 'user');
    }
    for (const change of entry.changes) {
      if (!change.after) continue;
      if (change.before?.id === change.after.id && change.before.dam && change.after.dam) {
        const result = world.applyUserEdit({
          type: 'restoreDam', x: change.x, y: change.y, id: change.before.id,
          group: change.after.pendingDam?.group ?? change.after.dam.group, dam: change.before.dam,
        });
        if (!result.ok) problems.push(result.reason);
        continue;
      }
      const current = world.map.featureAt(change.x, change.y);
      if (current && current.id === change.after.id) world.applyUserEdit({ type: 'removeFeature', x: change.x, y: change.y });
      else if (!current && change.after.kind !== 'construction_site') problems.push('something it made was already gone');
    }
    if (entry.groundTarget !== null) {
      let kept = 0;
      for (const tile of entry.ground) {
        const now = world.map.groundAt(tile.x, tile.y);
        // Restoring, not painting: the ground under a road may be given back though painting it is refused.
        if (now === entry.groundTarget && now !== tile.before) world.applyUserEdit({ type: 'restoreGround', x: tile.x, y: tile.y, ground: tile.before });
        else if (now !== tile.before) kept++;
      }
      if (kept > 0) problems.push(`${kept} tiles of ground had been changed again and were left`);
    }
    // What the placement had to clear to make room (flowers, a stump) is planted again.
    let notRestored = 0;
    for (const change of entry.changes) {
      if (!change.before || change.before.site || change.after?.id === change.before.id) continue;
      const result = world.applyUserEdit({ type: 'placeFeature', x: change.before.x, y: change.before.y, kind: change.before.kind });
      if (!result.ok) notRestored++;
    }
    if (notRestored > 0) problems.push(`${notRestored} things it had cleared could not be put back`);
    this.worlds.flushNow();
    const partial = [...new Set(problems)].join('; ');
    return { ok: true, summary: `Undid ${entry.label}.`, ...(partial ? { partial: capitalise(partial) } : {}), remaining: remaining() };
  }

  // ---- Pieces --------------------------------------------------------------------------------

  private remember(entry: UndoEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
  }

  /** Runs `fn` and returns what it did to features, tile by tile, as a net before and after. */
  private record<T>(fn: () => T): { result: T; changes: NetChange[]; animalsAdded: string[] } {
    const events: SimEvent[] = [];
    this.recording = events;
    let result: T;
    try {
      result = fn();
    } finally {
      this.recording = undefined;
    }
    const byTile = new Map<string, { x: number; y: number; before: FeatureView | null; after: FeatureView | null }>();
    for (const event of events) {
      if (event.type !== 'featureChanged') continue;
      const key = `${event.x},${event.y}`;
      const seen = byTile.get(key);
      if (seen) seen.after = event.after;
      else byTile.set(key, { x: event.x, y: event.y, before: event.before, after: event.after });
    }
    const animalsAdded = events.flatMap((event) => (event.type === 'animalAdded' ? [event.animalId] : []));
    return { result, changes: [...byTile.values()].filter((c) => c.before?.id !== c.after?.id || c.before?.kind !== c.after?.kind ||
      c.before?.dam?.group !== c.after?.dam?.group || c.before?.pendingDam?.group !== c.after?.pendingDam?.group), animalsAdded };
  }

  private naturalKind(id: string): FeatureKind | undefined {
    return NATURE_KINDS.includes(id) ? this.world.kinds.features.get(id) : undefined;
  }

  /** The feature kind a placeable's pieces are, or null when they become ground (a road tile). */
  private featureOfPlaceable(id: string): string | null {
    const becomes = this.world.placeables.get(id)?.becomes;
    return becomes !== undefined && 'feature' in becomes ? becomes.feature : null;
  }

  private labelOf(feature: FeatureView): string {
    if (feature.site) return `${this.world.placeables.get(feature.site.placeable)?.title.toLowerCase() ?? 'building'} site`;
    return this.world.kinds.features.get(feature.kind)?.label ?? feature.kind;
  }

  /** The simulation's request for an editor placement, or a sentence saying what is missing. */
  private toSimRequest(request: EditorPlacement): PlacementRequest | string {
    const base = { placeable: request.placeable, source: 'user' as const };
    if (request.around) return { ...base, around: request.around };
    if (request.from && request.to) return { ...base, from: request.from, to: request.to };
    if (request.at) return { ...base, at: request.at, ...(request.size ? { size: request.size } : {}) };
    return 'Say where to put it.';
  }
}

function point(p: { x: number; y: number }): TilePoint {
  return { x: p.x, y: p.y };
}

function laySummary(placed: number, skipped: number): string {
  const word = placed === 1 ? 'tile' : 'tiles';
  return `Placed ${placed} ${word} and skipped ${skipped}.`;
}

function capitalise(text: string): string {
  const trimmed = text.trim();
  const sentence = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

/** Whether putting a feature back loses something about it: growth stage, harvests used. */
function growsOrWears(world: World, kindId: string): boolean {
  const kind = world.kinds.features.get(kindId);
  return kind !== undefined && (kind.transition !== undefined || kind.harvest !== undefined);
}

/** Ways a placeable may be placed, in the order the palette prefers them. */
export function placementModes(def: PlaceableDefinition): PlacementMode[] {
  const modes: PlacementMode[] = [];
  if (def.shapes.includes('on_water')) modes.push('water');
  if (def.shapes.includes('line')) modes.push('line');
  if (def.shapes.includes('rectangle')) modes.push('rectangle');
  if (def.shapes.includes('perimeter')) modes.push('perimeter');
  if (def.shapes.includes('free_ground') || modes.length === 0) modes.push('single');
  return modes;
}

function describePlaceable(def: PlaceableDefinition, world: World): PlaceableInfo {
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    category: def.category,
    custom: def.custom,
    feature: 'feature' in def.becomes ? def.becomes.feature : null,
    ground: 'ground' in def.becomes ? def.becomes.ground : null,
    animal: 'animal' in def.becomes ? def.becomes.animal : null,
    footprint: { w: def.footprint.w, h: def.footprint.h },
    modes: placementModes(def),
    cost: { ...def.cost },
    workSeconds: Math.round(def.workMs / 1000),
    instantOnly: def.instant,
    blocksMovement: 'feature' in def.becomes && world.kinds.features.get(def.becomes.feature)?.blocksMovement === true,
    natural: false,
  };
}

function describeNature(kind: FeatureKind): PlaceableInfo {
  const size = footprintOf(kind);
  return {
    id: kind.id,
    title: capitalise(kind.label).replace(/\.$/, ''),
    description: `A ${kind.label}, placed straight onto the map.`,
    category: 'nature',
    custom: false,
    feature: kind.id,
    ground: null,
    animal: null,
    footprint: size,
    modes: ['single'],
    cost: {},
    workSeconds: 0,
    instantOnly: true,
    blocksMovement: kind.blocksMovement,
    natural: true,
  };
}
