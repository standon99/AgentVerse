import { formatPoint, normalizeRect, rectContains, type Rect } from '../core/geometry.js';
import type { Placer, TileGrid } from './tile-grid.js';

export interface ProtectedZone {
  readonly id: string;
  readonly rect: Rect;
  readonly label: string;
}

/**
 * The rule that the world works around the user: anything the user placed or painted, and
 * everything inside a protected zone, may be changed only by the user. Natural change (`world`)
 * is held to the same rule, so a user's sapling does not rot away behind their back.
 */
export class ProtectionPolicy {
  private readonly grid: TileGrid;
  private readonly zoneList: ProtectedZone[];

  constructor(grid: TileGrid, zones: readonly ProtectedZone[] = []) {
    this.grid = grid;
    this.zoneList = zones.map((z) => ({ ...z, rect: normalizeRect(z.rect) }));
  }

  zones(): readonly ProtectedZone[] {
    return this.zoneList;
  }

  addZone(zone: ProtectedZone): void {
    if (this.zoneList.some((z) => z.id === zone.id)) throw new Error(`Zone ${zone.id} already exists.`);
    this.zoneList.push({ ...zone, rect: normalizeRect(zone.rect) });
  }

  removeZone(id: string): boolean {
    const i = this.zoneList.findIndex((z) => z.id === id);
    if (i < 0) return false;
    this.zoneList.splice(i, 1);
    return true;
  }

  zoneAt(x: number, y: number): ProtectedZone | undefined {
    return this.zoneList.find((z) => rectContains(z.rect, { x, y }));
  }

  /** Why `by` may not change tile (x, y), or null when it may. */
  reasonIfProtected(x: number, y: number, by: Placer): string | null {
    if (by === 'user') return null;
    const zone = this.zoneAt(x, y);
    if (zone !== undefined) return `tile ${formatPoint({ x, y })} is inside the protected zone "${zone.label}"`;
    if (this.grid.featureAt(x, y)?.placedBy === 'user') return `the ${this.describeFeature(x, y)} at ${formatPoint({ x, y })} was placed by the user`;
    if (this.grid.isUserTile(x, y)) return `tile ${formatPoint({ x, y })} was shaped by the user`;
    return null;
  }

  isProtected(x: number, y: number, by: Placer): boolean {
    return this.reasonIfProtected(x, y, by) !== null;
  }

  private describeFeature(x: number, y: number): string {
    return this.grid.featureAt(x, y)?.kind.replace(/_/g, ' ') ?? 'feature';
  }
}
