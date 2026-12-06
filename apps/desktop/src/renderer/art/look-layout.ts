import type { AnimationFrame, AssetManifest, GameAnimation, Look, LookPart, PartDefinition, SheetDirection } from './manifest.js';
import { SHEET_DIRECTIONS } from './manifest.js';

/**
 * Which pixels make up a villager frame, without touching any pixels: the layer draw calls in
 * order and the colour substitutions per part. Ported from tools/asset-pipeline/runtime/compose.mjs
 * (tests compare the two), so the canvas compositor only has to execute these calls.
 */

export type Rgb = readonly [number, number, number];

export interface DrawCall {
  readonly z: number;
  /** Position of the part in the look; breaks ties in z, keeping the look's order. */
  readonly order: number;
  readonly entry: LookPart;
  readonly part: PartDefinition;
  readonly file: string;
  readonly sx: number;
  readonly sy: number;
  readonly w: number;
  readonly h: number;
  readonly dx: number;
  readonly dy: number;
}

export function drawCalls(manifest: AssetManifest, look: Look, animation: string, direction: SheetDirection, frameIndex: number): { size: number; calls: DrawCall[] } {
  const characters = manifest.characters;
  const anim = characters.animations[animation];
  if (!anim) throw new Error(`Unknown animation ${animation}`);
  const frame = anim.frames[frameIndex];
  if (!frame) throw new Error(`${animation} has no frame ${frameIndex}`);
  const row = characters.directions.indexOf(direction);
  if (row < 0) throw new Error(`Unknown direction ${direction}`);
  const size = anim.frameSize;
  const sheetSize = characters.sheet.frameSize;
  const offset = (size - sheetSize) / 2;
  const calls: DrawCall[] = [];
  look.parts.forEach((entry, order) => {
    const part = manifest.parts[entry.part];
    if (!part) throw new Error(`Unknown part ${entry.part}`);
    if (!part.bodyTypes.includes(look.bodyType)) throw new Error(`${entry.part} has no ${look.bodyType} version`);
    for (const layer of part.layers) {
      if (!layer.bodyTypes.includes(look.bodyType)) continue;
      if (layer.custom) {
        if (layer.custom !== anim.tool) continue;
        calls.push({ z: layer.zPos, order, entry, part, file: layer.file, sx: (frame.toolCol ?? 0) * size, sy: row * size, w: size, h: size, dx: 0, dy: 0 });
      } else {
        const columns = layer.frames[frame.base] ?? 0;
        if (frame.col >= columns) continue;
        const base = characters.sheet.animations[frame.base];
        if (!base) continue;
        calls.push({ z: layer.zPos, order, entry, part, file: layer.file, sx: frame.col * sheetSize, sy: (base.row + row) * sheetSize, w: sheetSize, h: sheetSize, dx: offset, dy: offset });
      }
    }
  });
  calls.sort((a, b) => a.z - b.z || a.order - b.order);
  return { size, calls };
}

export function hexToRgb(hex: string): Rgb {
  const s = hex.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

/**
 * Colour substitutions for one part of a look: each colour of the slot's base ramp becomes the
 * same step of the chosen ramp. Skin and eye slots follow the look unless the part sets them.
 */
export function colorMapFor(manifest: AssetManifest, part: PartDefinition, entry: LookPart, look: Look): (readonly [Rgb, Rgb])[] {
  const map: (readonly [Rgb, Rgb])[] = [];
  for (const slot of part.recolor ?? []) {
    let target = entry.colors?.[slot.slot];
    if (!target && slot.material === 'body') target = look.skin;
    if (!target && slot.material === 'eye') target = look.eyes;
    if (!target || target === slot.base) continue;
    const material = manifest.characters.materials[slot.material];
    const from = material?.ramps[slot.base];
    const to = material?.ramps[target];
    if (!from || !to) throw new Error(`No ${slot.material} ramp "${target}"`);
    from.forEach((colour, i) => {
      const replacement = to[i];
      if (replacement) map.push([hexToRgb(colour), hexToRgb(replacement)]);
    });
  }
  return map;
}

/** A stable text key for a colour map, so recoloured sheets can be shared between looks. */
export function colorMapKey(map: readonly (readonly [Rgb, Rgb])[]): string {
  return map.map(([from, to]) => `${from.join(',')}>${to.join(',')}`).join(';');
}

/** A look plus the tool an animation needs; tools are not part of looks. */
export function withTool(look: Look, toolId: string | null): Look {
  return toolId ? { ...look, parts: [...look.parts, { part: toolId }] } : look;
}

/**
 * How one animation is laid out in an atlas: each distinct picture once. Many animations repeat
 * frames (the axe swing holds its last pose for four frames), so this saves memory and work.
 */
export interface StripLayout {
  /** For each distinct cell, the index of the first animation frame that shows it. */
  readonly cells: readonly number[];
  /** For each animation frame, the cell it shows. */
  readonly frameToCell: readonly number[];
}

export function stripLayout(anim: GameAnimation): StripLayout {
  const cells: number[] = [];
  const frameToCell: number[] = [];
  const seen = new Map<string, number>();
  anim.frames.forEach((frame: AnimationFrame, index) => {
    const key = `${frame.base}:${frame.col}:${frame.toolCol ?? -1}`;
    let cell = seen.get(key);
    if (cell === undefined) {
      cell = cells.length;
      seen.set(key, cell);
      cells.push(index);
    }
    frameToCell.push(cell);
  });
  return { cells, frameToCell };
}

export { SHEET_DIRECTIONS };
