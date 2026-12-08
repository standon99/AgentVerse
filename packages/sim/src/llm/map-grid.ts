import { AsciiMap, DEFAULT_GLYPHS } from '../render/ascii-map.js';
import type { MapView } from '../world/map-view.js';

export const MAP_HEADING = 'Map (one character per tile; columns x, rows y):';

/** Draws the static map with aligned coordinates and a legend for the tiles shown. */
export function renderMapGrid(map: MapView): string {
  const rows = new AsciiMap().render(map);
  const rowLabelWidth = String(map.height - 1).length;
  const lines = [MAP_HEADING];
  const columnDigits = Math.max(2, String(map.width).length);
  for (let digit = columnDigits - 1; digit >= 0; digit--) {
    const columns = Array.from({ length: map.width }, (_, x) => Math.floor(x / 10 ** digit) % 10);
    lines.push(' '.repeat(rowLabelWidth + 1) + columns.join(''));
  }
  for (const [y, row] of rows.entries()) lines.push(`${String(y).padStart(rowLabelWidth)} ${row}`);
  lines.push(...mapLegend(new Set(rows.join(''))));
  return lines.join('\n');
}

function mapLegend(used: ReadonlySet<string>): string[] {
  const glyphs = DEFAULT_GLYPHS;
  const legend = (entries: readonly (readonly [string, string])[]): string =>
    entries.filter(([, glyph]) => used.has(glyph)).map(([kind, glyph]) => `${glyph} ${kind}`).join('  ');
  const features = legend(Object.entries(glyphs.features));
  const ground = legend([
    ...Object.entries(glyphs.ground).filter(([kind]) => kind !== 'meadow')
      .map(([kind, glyph]) => [kind === 'grass' ? 'grass/meadow' : kind, glyph] as const),
    ['shallow_water', glyphs.shallowWater],
    ['deep_water', glyphs.deepWater],
    ['custom/unknown', glyphs.unknown],
  ]);
  const lines = [features, ground].filter((line) => line !== '');
  return lines.map((line, index) => index === 0 ? `Legend: ${line}` : line);
}
