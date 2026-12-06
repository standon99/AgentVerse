import type { BuildMode, PlaceableInfo, PlacementPreviewReply } from '@agent-village/protocol';

/** The first recommendation, with a count of any others. */
export function formatAdvice(advice: readonly string[] | undefined): string {
  if (!advice?.length) return '';
  const first = advice[0] ?? '';
  return advice.length === 1 ? first : `${first} (and ${advice.length - 1} more)`;
}

/** "6 wood, 2 stone", or "free" when nothing is needed. */
export function formatCost(cost: Readonly<Record<string, number>>): string {
  const parts = Object.entries(cost)
    .filter(([, n]) => n > 0)
    .map(([item, n]) => `${n} ${item}`);
  return parts.length === 0 ? 'free' : parts.join(', ');
}

/** "2 × 2" in tiles; a run or ring is "1 tile each". */
export function formatFootprint(entry: PlaceableInfo): string {
  const { w, h } = entry.footprint;
  const perTile = w === 1 && h === 1 && entry.modes.some((m) => m === 'line' || m === 'perimeter' || m === 'water');
  return perTile ? 'per tile' : `${w}×${h}`;
}

/** "about 40 s", "about 2 min". */
export function formatWork(seconds: number): string {
  if (seconds < 90) return `about ${Math.max(1, Math.round(seconds))} s`;
  return `about ${Math.round(seconds / 60)} min`;
}

/** Palette order and titles of the groups. "My things" comes first: it is the user's own. */
export const GROUPS = [
  { id: 'custom', title: 'My things' },
  { id: 'infrastructure', title: 'Infrastructure' },
  { id: 'farming', title: 'Farming' },
  { id: 'housing', title: 'Housing' },
  { id: 'decoration', title: 'Decoration' },
  { id: 'animals', title: 'Animals' },
  { id: 'nature', title: 'Nature' },
  { id: 'ground', title: 'Ground' },
] as const;

export type GroupId = (typeof GROUPS)[number]['id'];

/** Which palette group an entry belongs to: the user's own kinds are together, whatever category they chose. */
export function groupOf(entry: PlaceableInfo): GroupId {
  return entry.custom ? 'custom' : entry.category;
}

/** The entries of each group, in palette order; "My things" is always there, empty or not. */
export function groupEntries(entries: readonly PlaceableInfo[]): { id: GroupId; title: string; entries: PlaceableInfo[] }[] {
  return GROUPS.map((group) => ({ id: group.id, title: group.title, entries: entries.filter((entry) => groupOf(entry) === group.id) }));
}

/** What the status line says about a placement: what it is, what it costs, and how it will be built. */
export function describePreview(entry: PlaceableInfo, preview: Extract<PlacementPreviewReply, { ok: true }>, build: BuildMode): string {
  const what = preview.tiles.length > 1 && entry.modes.some((m) => m !== 'single') ? `${entry.title}, ${preview.tiles.length} tiles` : entry.title;
  if (entry.natural) return `${what}. Click to plant it.`;
  const cost = Object.keys(preview.cost).length > 0 || !entry.instantOnly ? ` Cost: ${formatCost(preview.cost)}.` : '';
  if (entry.instantOnly || build === 'instantly') return `${what}.${cost} Appears at once.`;
  return `${what}.${cost} Villagers build it, ${formatWork(preview.workSeconds)} of work.`;
}
