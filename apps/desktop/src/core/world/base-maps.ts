/// <reference types="vite/client" />
import { createDefaultKinds, readMapData } from '@agentverse/sim';
import type { BaseMap } from './map-library.js';

interface IndexEntry {
  readonly id: string;
  readonly name: string;
  readonly file: string;
  readonly description: string;
}

const indexes = import.meta.glob<readonly IndexEntry[]>('../../../../../base-maps/index.json', { eager: true, import: 'default' });
const files = import.meta.glob<unknown>('../../../../../base-maps/*.agentverse-map.json', { eager: true, import: 'default' });
const kinds = createDefaultKinds();

/** The maps shipped with both the desktop app and browser preview, in display order. */
export const baseMaps: readonly BaseMap[] = indexes['../../../../../base-maps/index.json']!.map(({ id, name, file, description }) => {
  const map = readMapData(files['../../../../../base-maps/' + file]);
  const customBuildings = new Set(map.customKinds.filter((kind) => kind.tags?.includes('building')).map((kind) => kind.id));
  const buildings = map.features.filter(({ kind }) => kinds.features.get(kind)?.tags.includes('building') || customBuildings.has(kind)).length;
  return { id, name, description, width: map.width, height: map.height, seed: String(map.seed), buildings, map };
});
