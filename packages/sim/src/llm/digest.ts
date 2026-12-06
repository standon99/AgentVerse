import { formatPoint } from '../core/geometry.js';
import type { WorldTheme } from '../generation/theme.js';
import type { Villager } from '../villagers/villager.js';
import type { WaterField } from '../water/water-system.js';
import type { KindRegistries } from '../world/kinds.js';
import type { Landmark, LandmarkIndex } from '../world/landmarks.js';
import type { ProtectedZone } from '../world/protection.js';
import type { SimClock } from '../world/sim-clock.js';
import type { TileGrid } from '../world/tile-grid.js';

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
}

/** Landmarks beyond this many per kind are summarised as a count, to bound the digest's size. */
const MAX_PER_KIND = 4;

/**
 * A compact plain-text world summary for the director. Plain lines rather than JSON: about half
 * the tokens for the same facts, and models read it just as well. Layout:
 *
 *   theme and guidance / time / totals / villagers / landmarks / protected zones / recent events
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
    lines.push(this.totals());
    lines.push(`Villagers (id@place doing; E=energy S=social C=curiosity 0-100; carrying ${this.itemKey()}):`);
    for (const v of this.input.villagers) lines.push(this.villagerLine(v));
    lines.push('Landmarks (id area: contents):');
    lines.push(...this.landmarkLines());
    if (this.input.zones.length > 0) {
      lines.push(`Protected by the user (never change): ${this.input.zones.map((z) => `${z.label} x${z.rect.x0}-${z.rect.x1},y${z.rect.y0}-${z.rect.y1}`).join('; ')}`);
    }
    if (this.input.notes.length > 0) lines.push(`Recent: ${this.input.notes.slice(-6).join('; ')}`);
    return lines.join('\n');
  }

  private totals(): string {
    const counts = this.countFeatures(null);
    const carried = new Map<string, number>();
    for (const v of this.input.villagers) for (const [item, n] of Object.entries(v.inventory)) carried.set(item, (carried.get(item) ?? 0) + n);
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
    const carry = this.input.kinds.items
      .all()
      .filter((item) => v.count(item.id) > 0)
      .map((item) => `${item.id.charAt(0)}${v.count(item.id)}`)
      .join(' ');
    return `${v.id}@${place} ${doing} E${Math.round(n.energy)} S${Math.round(n.social)} C${Math.round(n.curiosity)}${carry === '' ? '' : ` ${carry}`}`;
  }

  private placeOf(v: Villager): string {
    const near = this.input.landmarks.near(v.position, 3);
    if (near === undefined) return formatPoint(v.position);
    return near.inside ? near.landmark.id : `near_${near.landmark.id}`;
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
    if (parts.length === 0) parts.push(`${l.tiles.length} open tiles`);
    return `${l.id} ${area}: ${parts.join(', ')}`;
  }

  /** "w=wood s=stone ...": one-letter item codes keep thirty villager lines short. */
  private itemKey(): string {
    return this.input.kinds.items
      .all()
      .map((i) => `${i.id.charAt(0)}=${i.id}`)
      .join(' ');
  }

  /** Feature counts by kind label, over the given tiles or the whole map. */
  private countFeatures(tiles: readonly number[] | null): Map<string, number> {
    const counts = new Map<string, number>();
    const grid = this.input.grid;
    const add = (i: number): void => {
      const f = grid.featureAtIndex(i);
      if (f === undefined) return;
      const label = this.input.kinds.features.get(f.kind)?.label ?? f.kind;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    };
    if (tiles === null) for (let i = 0; i < grid.size; i++) add(i);
    else for (const t of tiles) add(t);
    return counts;
  }
}
