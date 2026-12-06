import type {
  BuildMode,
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
} from '@agent-village/protocol';
import { footprintOf, type FeatureKind, type FeatureView, type PlaceableDefinition, type PlacementRequest, type SimEvent, type World } from '@agent-village/sim';
import type { WorldService } from './world-service.js';

/** The kinds the palette offers under "nature", in order. Only those the world knows are listed. */
export const NATURE_KINDS: readonly string[] = ['tree', 'young_tree', 'sapling', 'rock', 'bush', 'flowers', 'pebbles'];

/** How many edits are remembered for undo. */
export const UNDO_LIMIT = 50;

/** Ground the user cannot put an obstacle on: the planner keeps roads and farmland clear, so does the editor. */
const KEPT_CLEAR_GROUND: ReadonlySet<string> = new Set(['road', 'tilled_soil']);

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
      readonly placementId: string | null;
      readonly changes: readonly NetChange[];
      /** Ground of the tiles before, for things that become ground (a road, a farm plot). */
      readonly ground: readonly { readonly x: number; readonly y: number; readonly before: string }[];
      readonly groundTarget: string | null;
    }
  | { readonly kind: 'move'; readonly label: string; readonly featureId: string; readonly back: TilePoint }
  | { readonly kind: 'remove'; readonly label: string; readonly feature: FeatureView }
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

  constructor(private readonly worlds: WorldService) {
    worlds.onSimEvent((event) => {
      if (this.recording && event.type === 'featureChanged') this.recording.push(event);
      if (event.type === 'customKindChanged') {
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
    const stock = world.placeables.all().map((def) => describePlaceable(def, world));
    const nature = NATURE_KINDS.flatMap((id) => {
      const kind = world.kinds.features.get(id);
      return kind ? [describeNature(kind)] : [];
    });
    return { placeables: [...stock, ...nature] };
  }

  onPlaceablesChanged(listener: (catalogue: PlaceableCatalogue) => void): () => void {
    this.catalogueListeners.add(listener);
    return () => this.catalogueListeners.delete(listener);
  }

  // ---- Placing -------------------------------------------------------------------------------

  preview(request: EditorPlacement): PlacementPreviewReply {
    const natural = this.naturalKind(request.placeable);
    if (natural) {
      if (!request.at) return { ok: false, reason: 'Say which tile.' };
      const why = this.whyNaturalRefused(natural, request.at);
      return why ? { ok: false, reason: why } : { ok: true, tiles: [request.at], cost: {}, workSeconds: 0, summary: `${capitalise(natural.label)} at ${request.at.x},${request.at.y}` };
    }
    const simRequest = this.toSimRequest(request);
    if (typeof simRequest === 'string') return { ok: false, reason: simRequest };
    const dry = this.whyNotOnWater(request);
    if (dry) return { ok: false, reason: dry };
    const preview = this.world.previewPlacement(simRequest);
    if (!preview.ok) return { ok: false, reason: capitalise(preview.reason) };
    const instant = this.world.placeables.get(request.placeable)?.instant === true;
    return { ok: true, tiles: preview.tiles.map(point), cost: { ...preview.cost }, workSeconds: instant ? 0 : Math.round(preview.workMs / 1000), summary: capitalise(preview.summary) };
  }

  place(request: EditorPlacement, build: BuildMode): PlaceReply {
    const natural = this.naturalKind(request.placeable);
    if (natural) return request.at ? this.placeNatural(natural.id, request.at) : { ok: false, reason: 'Say which tile.' };
    const simRequest = this.toSimRequest(request);
    if (typeof simRequest === 'string') return { ok: false, reason: simRequest };
    const dry = this.whyNotOnWater(request);
    if (dry) return { ok: false, reason: dry };
    const world = this.world;
    const def = world.placeables.get(request.placeable);
    const planned = world.previewPlacement(simRequest);
    // Ground the placement will change, noted now because the change itself reports no "before".
    const ground = planned.ok ? planned.tiles.map((t) => ({ x: t.x, y: t.y, before: world.map.groundAt(t.x, t.y) })) : [];
    const { result, changes } = this.record(() => {
      const placed = world.place(simRequest);
      if (placed.accepted && build === 'instantly') world.completeConstructionNow(placed.placementId);
      return placed;
    });
    if (!result.accepted) return { ok: false, reason: capitalise(result.reason) };
    this.worlds.flushNow();
    const label = `the ${def?.title.toLowerCase() ?? request.placeable} you placed`;
    this.remember({
      kind: 'place',
      label,
      placementId: build === 'instantly' ? null : result.placementId,
      changes,
      ground,
      groundTarget: def && 'ground' in def.becomes ? def.becomes.ground : null,
    });
    return {
      ok: true,
      placementId: build === 'instantly' || result.siteIds.length === 0 ? null : result.placementId,
      tiles: result.tiles.map(point),
      summary: capitalise(build === 'instantly' ? `Built ${result.summary}` : `Placed ${result.summary}`),
    };
  }

  placeNatural(kindId: string, at: TilePoint): PlaceReply {
    const kind = this.naturalKind(kindId);
    if (!kind) return { ok: false, reason: 'That cannot be placed on the map by hand.' };
    const why = this.whyNaturalRefused(kind, at);
    if (why) return { ok: false, reason: why };
    const { result, changes } = this.record(() => this.world.applyUserEdit({ type: 'placeFeature', x: at.x, y: at.y, kind: kind.id }));
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    this.worlds.flushNow();
    this.remember({ kind: 'place', label: `the ${kind.label} you planted`, placementId: null, changes, ground: [], groundTarget: null });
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
    const count = this.world.completeConstructionNow(placementId);
    this.worlds.flushNow();
    return count === 0 ? { ok: false, reason: 'There is nothing being built.' } : { ok: true, summary: count === 1 ? 'Finished the building at once.' : `Finished ${count} pieces at once.` };
  }

  // ---- Moving and removing -------------------------------------------------------------------

  previewMove(from: TilePoint, to: TilePoint): EditReply {
    const feature = this.world.map.featureAt(from.x, from.y);
    if (!feature) return { ok: false, reason: `There is nothing to move at ${from.x},${from.y}.` };
    const why = this.whyMoveRefused(feature, to);
    return why ? { ok: false, reason: why } : { ok: true, summary: 'It fits there.' };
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
      case 'place':
        return this.undoPlace(entry, remaining);
    }
  }

  private undoRemove(entry: Extract<UndoEntry, { kind: 'remove' }>, remaining: () => number): UndoReply {
    const { feature } = entry;
    const world = this.world;
    if (feature.site) {
      // A removed site comes back as a fresh one: its delivered materials and work are not restored.
      const placed = world.place({ placeable: feature.site.placeable, at: { x: feature.x, y: feature.y }, source: 'user' });
      this.worlds.flushNow();
      return placed.accepted
        ? { ok: true, summary: `Put ${entry.label} back as a new site.`, partial: 'Its progress starts over.', remaining: remaining() }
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
    // Open sites go first, so their materials go back to the villagers.
    if (entry.placementId !== null && world.sites().some((s) => s.site?.placementId === entry.placementId)) {
      world.cancelPlacement(entry.placementId, 'user');
    }
    for (const change of entry.changes) {
      if (!change.after) continue;
      const current = world.map.featureAt(change.x, change.y);
      if (current && current.id === change.after.id) world.applyUserEdit({ type: 'removeFeature', x: change.x, y: change.y });
      else if (!current && change.after.kind !== 'construction_site') problems.push('something it made was already gone');
    }
    if (entry.groundTarget !== null) {
      let kept = 0;
      for (const tile of entry.ground) {
        const now = world.map.groundAt(tile.x, tile.y);
        if (now === entry.groundTarget && now !== tile.before) world.applyUserEdit({ type: 'setGround', x: tile.x, y: tile.y, ground: tile.before });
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
  private record<T>(fn: () => T): { result: T; changes: NetChange[] } {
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
    return { result, changes: [...byTile.values()].filter((c) => c.before?.id !== c.after?.id || c.before?.kind !== c.after?.kind) };
  }

  /**
   * The simulation accepts a bridge or dam "at" a dry tile as a one-tile piece; on the map that is a
   * bridge over grass, so the editor asks for the water it is to span.
   */
  private whyNotOnWater(request: EditorPlacement): string | null {
    const def = this.world.placeables.get(request.placeable);
    if (!def?.shapes.includes('on_water') || !request.at) return null;
    const { x, y } = request.at;
    return this.world.map.inBounds(x, y) && this.world.map.waterAt(x, y) === 0 ? `There is no water at ${x},${y} for a ${def.title.toLowerCase()} to cross.` : null;
  }

  private naturalKind(id: string): FeatureKind | undefined {
    return NATURE_KINDS.includes(id) ? this.world.kinds.features.get(id) : undefined;
  }

  private whyNaturalRefused(kind: FeatureKind, at: TilePoint): string | null {
    const map = this.world.map;
    const { w, h } = footprintOf(kind);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const x = at.x + dx;
        const y = at.y + dy;
        if (!Number.isInteger(x) || !Number.isInteger(y) || !map.inBounds(x, y)) return `A ${kind.label} at ${at.x},${at.y} would run off the map.`;
        if (map.waterAt(x, y) > 0) return `${x},${y} is under water.`;
        const other = map.featureAt(x, y);
        if (other) return `${x},${y} already holds a ${this.world.kinds.features.get(other.kind)?.label ?? other.kind}.`;
        const ground = map.groundAt(x, y);
        if (kind.blocksMovement && KEPT_CLEAR_GROUND.has(ground)) return `${x},${y} is ${ground.replace(/_/g, ' ')}, which is kept clear; plant beside it.`;
      }
    }
    return null;
  }

  /** The simulation's own rules for a move, checked without moving anything (it has no dry run). */
  private whyMoveRefused(feature: FeatureView, to: TilePoint): string | null {
    const world = this.world;
    const map = world.map;
    if (!Number.isInteger(to.x) || !Number.isInteger(to.y) || !map.inBounds(to.x, to.y) || !map.inBounds(to.x + feature.w - 1, to.y + feature.h - 1)) {
      return `The ${feature.w} by ${feature.h} footprint does not fit on the map at ${to.x},${to.y}.`;
    }
    if (to.x === feature.x && to.y === feature.y) return null;
    for (let dy = 0; dy < feature.h; dy++) {
      for (let dx = 0; dx < feature.w; dx++) {
        const other = map.featureAt(to.x + dx, to.y + dy);
        if (other && other.id !== feature.id) return `A ${world.kinds.features.get(other.kind)?.label ?? other.kind} is in the way at ${to.x + dx},${to.y + dy}.`;
      }
    }
    const kind = world.kinds.features.get(feature.kind);
    if (kind && !kind.placeableOnWater && kind.crossesWater !== true) {
      for (let dy = 0; dy < feature.h; dy++) {
        for (let dx = 0; dx < feature.w; dx++) {
          if (map.waterAt(to.x + dx, to.y + dy) > 0) return `A ${kind.label} cannot stand in water.`;
        }
      }
    }
    return null;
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
    // The editor has no animals category yet; they show with the decorations until it does.
    category: def.category === 'animals' ? 'decoration' : def.category,
    custom: def.custom,
    feature: 'feature' in def.becomes ? def.becomes.feature : null,
    ground: 'ground' in def.becomes ? def.becomes.ground : null,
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
    footprint: size,
    modes: ['single'],
    cost: {},
    workSeconds: 0,
    instantOnly: true,
    blocksMovement: kind.blocksMovement,
    natural: true,
  };
}
