import type { MapData } from './map-data.js';
import type { WorldTheme } from '../generation/theme.js';

function finite(...values: unknown[]): boolean {
  return values.every((value) => typeof value === 'number' && Number.isFinite(value));
}

function strings(...values: unknown[]): boolean {
  return values.every((value) => typeof value === 'string');
}

function amounts(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.values(value).every((amount) => Number.isSafeInteger(amount) && amount >= 0);
}

function validTheme(theme: WorldTheme): boolean {
  const { terrain, ground, water, forest, rocks, scatter, clearings } = theme;
  return strings(theme.id, theme.name, theme.guidance, theme.springKind)
    && finite(terrain?.elevationLevels, terrain?.hillScale, terrain?.tilt)
    && terrain.elevationLevels > 0 && terrain.hillScale > 0
    && strings(ground?.base, ground?.high, ground?.patch, ground?.shore) && finite(ground.highAbove, ground.patchCover)
    && finite(water?.springs, water?.pondChance, clearings?.count, clearings?.radius)
    && strings(rocks?.kind) && finite(rocks.onHigh, rocks.elsewhere, rocks.regrowAfterMs)
    && finite(forest?.cover, forest?.density, forest?.loneTrees, forest?.maxGrowth)
    && Array.isArray(forest.stages) && forest.stages.every((stage) => strings(stage?.kind) && finite(stage.share))
    && Array.isArray(scatter) && scatter.every((entry) => strings(entry?.kind) && finite(entry.chance))
    && Array.isArray(theme.villagerNames) && theme.villagerNames.every((name) => typeof name === 'string')
    && typeof theme.weather === 'object' && theme.weather !== null
    && typeof theme.landmarkLabels === 'object' && theme.landmarkLabels !== null;
}

/** Checks settings and contents that the simulation will use after the map is opened. */
export function validateMapContents(data: MapData): void {
  const invalid = (): never => { throw new Error('The map file is damaged.'); };
  if (!validTheme(data.theme) || !Object.values(data.stock).every(amounts)
    || !Object.values(data.placeableUsage).every((usage) => finite(usage?.lastMs, usage?.placed))
    || !data.zones.every((zone) => strings(zone?.id) && finite(zone.rect?.x0, zone.rect?.y0, zone.rect?.x1, zone.rect?.y1))
    || !data.customKinds.every((kind) => strings(kind?.id))) invalid();
  for (const feature of data.features) {
    if (!['world', 'user', 'director', 'autonomy'].includes(feature.placedBy)) invalid();
    if (feature.cartLoad !== undefined && !amounts(feature.cartLoad)) invalid();
    if (feature.dam && (!strings(feature.dam.group) || !finite(feature.dam.crest)
      || !['row', 'column'].includes(feature.dam.axis))) invalid();
    const { site } = feature;
    if (site === undefined) continue;
    if (!site || !strings(site.placementId, site.placeable, site.partOf)
      || !finite(site.workLeftMs, site.workTotalMs) || !amounts(site.needs) || !amounts(site.delivered)
      || !site.becomes || typeof site.becomes !== 'object'
      || ('ground' in site.becomes ? typeof site.becomes.ground !== 'string' : typeof site.becomes.feature !== 'string')) invalid();
  }
}
