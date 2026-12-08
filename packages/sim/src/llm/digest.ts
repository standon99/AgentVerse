import { formatPoint } from '../core/geometry.js';
import type { WorldTheme } from '../generation/theme.js';
import type { Villager } from '../villagers/villager.js';
import type { WaterField } from '../water/water-system.js';
import type { ItemKind, KindRegistries } from '../world/kinds.js';
import { isMaterial } from '../building/game-mode.js';
import type { Landmark, LandmarkIndex } from '../world/landmarks.js';
import type { ProtectedZone } from '../world/protection.js';
import type { SimClock } from '../world/sim-clock.js';
import type { TileGrid } from '../world/tile-grid.js';
import type { WeatherSystem } from '../world/weather.js';
import type { PlaceableCatalog } from '../building/placeables.js';
import { cluster } from '../world/landmarks.js';
import { renderMapGrid } from './map-grid.js';

export interface DigestInput {
  readonly theme: WorldTheme;
  readonly clock: SimClock;
  readonly grid: TileGrid;
  readonly kinds: KindRegistries;
  readonly water: WaterField | null;
  readonly landmarks: LandmarkIndex;
  readonly villagers: readonly Villager[];
  readonly zones: readonly ProtectedZone[];
  readonly notes: readonly string[];
  readonly treeTarget: number;
  readonly weather: WeatherSystem;
  readonly sites: readonly SiteGroup[];
  readonly placeables: PlaceableCatalog;
  /** One entry per finished storehouse. */
  readonly storehouses: readonly StorehouseSummary[];
  /** Animals per species (species ids, in a stable order). */
  readonly animalCounts: ReadonlyMap<string, number>;
}

export interface StorehouseSummary {
  readonly id: string;
  readonly at: { readonly x: number; readonly y: number };
  readonly stock: Readonly<Record<string, number>>;
}

export interface SiteGroup {
  readonly placementId: string;
  readonly placeable: string;
  readonly at: { readonly x: number; readonly y: number };
  readonly sites: number;
  readonly missing: Readonly<Record<string, number>>;
  readonly workLeftMs: number;
}

/** Open placements listed in full; the rest are counted. */
const MAX_SITES = 8;
const MAX_CROSSINGS = 6;

/** Landmarks beyond this many per kind are summarised as a count, to bound the digest's size. */
const MAX_PER_KIND = 4;

/**
 * A compact plain-text world summary for the director. Plain lines rather than JSON: about half
 * the tokens for the same facts, and models read it just as well. Layout:
 *
 *   theme and guidance / time / totals / villagers / landmarks / protected zones / recent events / map
 */
export class DigestBuilder {
  private readonly input: DigestInput;

  constructor(input: DigestInput) {
    this.input = input;
  }

  build(): string {
    const { theme, clock, grid } = this.input;
    const lines: string[] = [];
    lines.push(`World: ${theme.name}. ${theme.guidance}`);
    lines.push(`Time: ${clock.describe()}. Map ${grid.width}x${grid.height}, x east, y south.`);
    lines.push(this.weatherLine());
    lines.push(this.totals());
    lines.push(`Villagers (id@x,y [place] doing; E=energy S=social C=curiosity 0-100; carrying ${this.itemKey()}):`);
    for (const v of this.input.villagers) lines.push(this.villagerLine(v));
    lines.push('Landmarks (id area: contents):');
    lines.push(...this.landmarkLines());
    const building = this.siteLines();
    if (building.length > 0) lines.push('Being built (placement kind@x,y: what it still needs):', ...building);
    for (const store of this.input.storehouses) {
      const held = Object.entries(store.stock).filter(([k]) => isMaterial(k)).map(([k, n]) => `${k} ${n}`);
      lines.push(`Storehouse ${store.id}@${store.at.x},${store.at.y}: ${held.length > 0 ? held.join(', ') : 'empty'}`);
    }
    if (this.input.animalCounts.size > 0) lines.push(`Animals: ${[...this.input.animalCounts].map(([k, n]) => `${k} ${n}`).join(', ')}.`);
    const crossings = this.crossingLine();
    if (crossings !== null) lines.push(crossings);
    if (this.input.zones.length > 0) {
      lines.push(`Protected by the user (never change): ${this.input.zones.map((z) => `${z.label} x${z.rect.x0}-${z.rect.x1},y${z.rect.y0}-${z.rect.y1}`).join('; ')}`);
    }
    if (this.input.notes.length > 0) lines.push(`Recent: ${this.input.notes.slice(-6).join('; ')}`);
    lines.push(renderMapGrid(grid));
    return lines.join('\n');
  }

  private weatherLine(): string {
    const w = this.input.weather;
    const e = w.effects;
    const left = Math.max(0, Math.round((w.state.untilMs - this.input.clock.timeMs) / 60_000));
    const notes: string[] = [];
    if (e.cropGrowth > 1) notes.push(`crops grow ${e.cropGrowth}x`);
    if (!e.firesAllowed) notes.push('no fires');
    if (e.seekShelter) notes.push('villagers shelter, outdoor work paused');
    if (e.wanderRadius !== null) notes.push('poor visibility');
    return `Weather: ${w.kind}, about ${left} more min${notes.length > 0 ? ` (${notes.join(', ')})` : ''}.`;
  }

  private siteLines(): string[] {
    const groups = this.input.sites;
    const lines = groups.slice(0, MAX_SITES).map((g) => {
      const missing = Object.entries(g.missing).map(([k, n]) => `${n} ${k}`);
      const work = `${Math.round(g.workLeftMs / 1000)}s work`;
      const pieces = g.sites > 1 ? ` ${g.sites} pieces` : '';
      return `${g.placementId} ${g.placeable}@${g.at.x},${g.at.y}${pieces}: ${missing.length > 0 ? `${missing.join(', ')} + ` : ''}${work}`;
    });
    if (groups.length > MAX_SITES) lines.push(`(+${groups.length - MAX_SITES} more placements under construction)`);
    return lines;
  }

  /** Bridges and dams grouped into spans, since water blocks walking everywhere else. */
  private crossingLine(): string | null {
    const { grid, kinds } = this.input;
    const isCrossing = (i: number): boolean => {
      const f = grid.featureAtIndex(i);
      const k = f === undefined ? undefined : kinds.features.get(f.kind);
      return k !== undefined && (k.crossesWater === true || k.blocksWater);
    };
    const spans = cluster(grid, isCrossing, 1);
    if (spans.length === 0) return 'Crossings over water: none (water blocks walking).';
    const text = spans.slice(0, MAX_CROSSINGS).map((s) => {
      const a = grid.pointOf(s[0] as number);
      const kind = grid.featureAtIndex(s[0] as number)?.kind ?? 'bridge';
      return `${kind}@${a.x},${a.y}${s.length > 1 ? `(${s.length})` : ''}`;
    });
    return `Crossings over water (only way across): ${text.join(' ')}${spans.length > MAX_CROSSINGS ? ` +${spans.length - MAX_CROSSINGS} more` : ''}.`;
  }

  private totals(): string {
    const counts = this.countFeatures(null);
    const carried = new Map<string, number>();
    for (const v of this.input.villagers) for (const [item, n] of Object.entries(v.inventory)) if (isMaterial(item)) carried.set(item, (carried.get(item) ?? 0) + n);
    let wet = 0;
    let standing = 0;
    const depth = this.input.grid.waterArray();
    for (let i = 0; i < depth.length; i++) {
      if ((depth[i] as number) === 0) continue;
      wet++;
      if (this.input.water?.standing[i] === 1) standing++;
    }
    const feat = [...counts.entries()].map(([k, n]) => `${k} ${n}`).join(', ');
    const items = [...carried.entries()].map(([k, n]) => `${k} ${n}`).join(', ') || 'nothing';
    return `Totals: ${feat}; tree target ~${this.input.treeTarget}. Water tiles ${wet} (${standing} standing). Villagers carry: ${items}.`;
  }

  private villagerLine(v: Villager): string {
    const place = this.placeOf(v);
    const doing = v.lock !== null ? `BUSY(${v.lock.reason})` : v.task === null ? 'idle' : `${v.task.actionId}${v.task.source === 'autonomy' ? '' : `[${v.task.source}]`}`;
    const n = v.needs;
    const carry = this.countedItems()
      .filter((item) => v.count(item.id) > 0)
      .map((item) => `${this.code(item.id)}${v.count(item.id)}`)
      .join(' ');
    return `${v.id}@${formatPoint(v.position)} ${place}${doing} E${Math.round(n.energy)} S${Math.round(n.social)} C${Math.round(n.curiosity)}${carry === '' ? '' : ` ${carry}`}`;
  }

  private placeOf(v: Villager): string {
    const near = this.input.landmarks.near(v.position, 3);
    if (near === undefined) return '';
    return `${near.inside ? '' : 'near_'}${near.landmark.id} `;
  }

  private landmarkLines(): string[] {
    const byKind = new Map<string, Landmark[]>();
    for (const l of this.input.landmarks.all()) byKind.set(l.kind, [...(byKind.get(l.kind) ?? []), l]);
    const lines: string[] = [];
    for (const [kind, list] of byKind) {
      // The biggest places matter most to a director; the rest are counted.
      const shown = [...list].sort((a, b) => b.tiles.length - a.tiles.length).slice(0, MAX_PER_KIND);
      for (const l of shown.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))) lines.push(this.landmarkLine(l));
      if (list.length > shown.length) lines.push(`(+${list.length - shown.length} smaller ${kind} areas)`);
    }
    return lines;
  }

  private landmarkLine(l: Landmark): string {
    const b = l.bounds;
    const area = `x${b.x0}-${b.x1},y${b.y0}-${b.y1}`;
    const parts: string[] = [];
    let wet = 0;
    let deepest = 0;
    for (const t of l.tiles) {
      const d = this.input.grid.waterAtIndex(t);
      if (d > 0) wet++;
      deepest = Math.max(deepest, d);
    }
    if (wet > 0) parts.push(`${wet} water tiles, depth up to ${deepest}`);
    // The four most common things are enough to tell places apart.
    const top = [...this.countFeatures(l.tiles)].sort((a, b) => b[1] - a[1]).slice(0, 4);
    for (const [k, n] of top) parts.push(`${n} ${k}`);
    if (l.kind === 'farm') {
      const empty = l.tiles.filter((t) => this.input.grid.featureAtIndex(t) === undefined).length;
      if (empty > 0) parts.push(`${empty} unsown`);
    }
    if (parts.length === 0) parts.push(`${l.tiles.length} open tiles`);
    return `${l.id} ${area}: ${parts.join(', ')}`;
  }

  /** Only wood and stone are counted; whatever else villagers pick up is a keepsake and not reported. */
  private countedItems(): ItemKind[] {
    return this.input.kinds.items.all().filter((i) => isMaterial(i.id));
  }

  /** "w=wood s=stone": one-letter item codes keep thirty villager lines short. */
  private itemKey(): string {
    return this.countedItems()
      .map((i) => `${this.code(i.id)}=${i.id}`)
      .join(' ');
  }

  /** The shortest prefix of an item id that no other counted item shares (w, s). */
  private code(id: string): string {
    const others = this.countedItems().map((i) => i.id).filter((o) => o !== id);
    for (let n = 1; n < id.length; n++) {
      const p = id.slice(0, n);
      if (!others.some((o) => o.startsWith(p))) return p;
    }
    return id;
  }

  /** Feature counts by kind label, over the given tiles or the whole map. */
  private countFeatures(tiles: readonly number[] | null): Map<string, number> {
    const counts = new Map<string, number>();
    const grid = this.input.grid;
    const seen = new Set<string>();
    const add = (i: number): void => {
      const f = grid.featureAtIndex(i);
      // A hut covers four tiles but is one hut.
      if (f === undefined || seen.has(f.id)) return;
      seen.add(f.id);
      const label = this.input.kinds.features.get(f.kind)?.label ?? f.kind;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    };
    if (tiles === null) for (let i = 0; i < grid.size; i++) add(i);
    else for (const t of tiles) add(t);
    return counts;
  }
}
