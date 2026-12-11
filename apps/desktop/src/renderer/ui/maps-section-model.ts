import type { MapCommand, MapsReply, SavedMapInfo } from '@agentverse/protocol';

const replacement = 'This replaces the current terrain, buildings, objects, animals and stored materials. Your villagers stay, but their current town tasks end. A copy of the current map is saved first.';

/** The confirmation shown before an operation that can discard map data. */
export function mapConfirmation(command: MapCommand, name?: string): string | undefined {
  switch (command.type) {
    case 'load':
    case 'load-base':
      return `Load “${name}”? ${replacement}`;
    case 'import':
      return `Import a map? ${replacement}`;
    case 'generate':
      return `Generate a new environment? ${replacement}`;
    case 'wipe':
      return 'Wipe buildings and roads? Buildings, sites, placed objects, roads, tilled and painted ground, and stored materials will be cleared. Natural features, animals and villagers stay. A copy of the current map is saved first.';
    case 'delete':
      return `Permanently delete “${name}” from the library? The current town stays as it is.`;
    case 'save':
      return command.replace ? `Replace the saved map “${name}” with the current map? The earlier saved copy will be lost.` : undefined;
    default:
      return undefined;
  }
}

/** The saved maps in display order. */
export function newestMaps(saved: readonly SavedMapInfo[]): SavedMapInfo[] {
  return [...saved].sort((a, b) => b.savedAt - a.savedAt);
}

/** The single result sentence shown in the settings section. */
export function mapResult(reply: MapsReply): string {
  return reply.ok ? reply.summary ?? '' : reply.reason;
}
