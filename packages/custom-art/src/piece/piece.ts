import { createDefaultKinds, CUSTOM_PREFIX, validateCustomKind, type CustomKindDefinition, type PlaceableCategory, type Registry } from '@agent-village/sim';
import type { Clock } from '@agent-village/director';
import { anchorFor, canvasFor, CANVAS_SIZES, footprintLabel, isFootprint, MAX_FOOTPRINT, type CanvasSize, type Footprint } from '../kit/conventions.js';
import { MASTER_PALETTE } from '../kit/palette.js';
import { decodeRows, encodeRows } from '../grid/encoding.js';
import { PixelGrid } from '../grid/pixel-grid.js';
import { resizeToFootprint } from '../grid/toolkit.js';

export const PIECE_FORMAT = 'agent-village.custom-piece';
/** Version 1: the first. A later version adds a `migrate` step in `validatePiece`. */
export const PIECE_VERSION = 1;

/** The sim's limits, repeated so the editor can show them before anything is validated. */
export const MAX_TITLE_LENGTH = 40;
export const MAX_DESCRIPTION_LENGTH = 160;
export const MAX_TAGS = 8;
export const MAX_REQUEST_LENGTH = 500;
const MAX_LABEL_LENGTH = 200;

/** What a piece costs to build when villagers build it: the sim's own shape. */
export type BuildSpec = CustomKindDefinition['build'];

/** How a piece was made. Shown in the library ("drawn by you", "made by claude-opus-5-5 from ...") and kept on export. */
export type Provenance =
  | { readonly kind: 'drawn' }
  | { readonly kind: 'imported'; readonly fileName?: string; readonly changedShare: number }
  | { readonly kind: 'generated'; readonly artist: 'procedural'; readonly archetype: string; readonly request: string; readonly seed: number }
  | { readonly kind: 'generated'; readonly artist: 'model'; readonly model: string; readonly request: string };

/**
 * The art: palette-index rows in the one-character encoding (`grid/encoding.ts`), on the kit's
 * canvas for the footprint and size class. Anchor and sort line are derived by the kit's rules and
 * stored so the renderer needs no rules of its own.
 */
export interface PieceArt {
  /** The palette the indices refer to (`MASTER_PALETTE.id`). */
  readonly palette: string;
  readonly size: CanvasSize;
  readonly width: number;
  readonly height: number;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly sortY: number;
  readonly rows: readonly string[];
}

/** One user-made thing for the village: what the simulation needs, its art, and where it came from. Plain JSON. */
export interface CustomPiece {
  readonly format: typeof PIECE_FORMAT;
  readonly version: typeof PIECE_VERSION;
  /** `custom:<slug>`, the same id the simulation and the renderer use. */
  readonly id: string;
  readonly title: string;
  /** One line; the orchestrator reads it to decide when to build this. */
  readonly description: string;
  readonly category: PlaceableCategory;
  readonly footprint: Footprint;
  readonly blocksMovement: boolean;
  /** `{ instant: true }` appears at once; otherwise villagers bring `cost` and work `workSeconds`. */
  readonly build: BuildSpec;
  readonly tags: readonly string[];
  readonly art: PieceArt;
  readonly provenance: Provenance;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface NewPiece {
  /** Defaults to an id made from the title. */
  readonly id?: string;
  readonly title: string;
  readonly description: string;
  readonly category?: PlaceableCategory;
  readonly footprint: Footprint;
  readonly size: CanvasSize;
  /** Must be the canvas for footprint and size; use `resizeToFootprint` first if it is not. */
  readonly grid: PixelGrid;
  /** Default: decorations 1 by 1 can be walked past, everything else blocks. */
  readonly blocksMovement?: boolean;
  /** Default: appears at once. */
  readonly build?: BuildSpec;
  readonly tags?: readonly string[];
  readonly provenance: Provenance;
}

/** Turns any text into the part after `custom:`: lower-case letters, digits and underscores, at most 40. */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFKD')
    // Accents come apart from their letters under NFKD; drop them so "ü" reads as "u".
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/g, '');
  return slug === '' ? 'piece' : slug;
}

/** A fresh `custom:` id from a title, numbered (`_2`, `_3`, ...) past any already taken. */
export function pieceIdFor(title: string, taken: (id: string) => boolean = () => false): string {
  const base = slugify(title);
  if (!taken(`${CUSTOM_PREFIX}${base}`)) return `${CUSTOM_PREFIX}${base}`;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const id = `${CUSTOM_PREFIX}${base.slice(0, 40 - suffix.length).replace(/_+$/g, '')}${suffix}`;
    if (!taken(id)) return id;
  }
}

export function artFromGrid(grid: PixelGrid, size: CanvasSize): PieceArt {
  return { palette: MASTER_PALETTE.id, size, width: grid.width, height: grid.height, ...anchorFor(grid.height), rows: encodeRows(grid) };
}

/**
 * Builds a piece and validates it. Returns problems instead of throwing, as everything a user or
 * a model supplies can be wrong.
 */
export function createPiece(input: NewPiece, clock: Clock): PieceResult {
  const now = clock.now();
  const raw: CustomPiece = {
    format: PIECE_FORMAT,
    version: PIECE_VERSION,
    id: input.id ?? pieceIdFor(input.title),
    title: input.title.trim(),
    description: input.description.trim(),
    category: input.category ?? 'decoration',
    footprint: { w: input.footprint.w, h: input.footprint.h },
    blocksMovement: input.blocksMovement ?? !((input.category ?? 'decoration') === 'decoration' && input.footprint.w * input.footprint.h === 1),
    build: input.build ?? { instant: true },
    tags: [...(input.tags ?? [])],
    art: artFromGrid(input.grid, input.size),
    provenance: input.provenance,
    createdAtMs: now,
    updatedAtMs: now,
  };
  return validatePiece(raw);
}

/** The piece's picture. Throws only for a piece that never passed `validatePiece`. */
export function gridOf(piece: CustomPiece): PixelGrid {
  const decoded = decodeRows(piece.art.rows);
  if (!decoded.ok) throw new Error(`piece ${piece.id} has unreadable art: ${decoded.problems.join('; ')}`);
  return decoded.grid;
}

/** New art for a piece (same footprint and size class), with the time it changed. */
export function withArt(piece: CustomPiece, grid: PixelGrid, clock: Clock): PieceResult {
  return validatePiece({ ...piece, art: artFromGrid(grid, piece.art.size), updatedAtMs: clock.now() });
}

export type PieceDetails = Partial<Pick<CustomPiece, 'title' | 'description' | 'category' | 'blocksMovement' | 'build' | 'tags'>>;

/** Changes what the simulation sees (title, description, category, blocking, build, tags). The id never changes. */
export function withDetails(piece: CustomPiece, details: PieceDetails, clock: Clock): PieceResult {
  return validatePiece({ ...piece, ...details, updatedAtMs: clock.now() });
}

/**
 * Moves a piece to another footprint or size class, putting its art on the new canvas with its
 * base on the ground line and its middle kept in the middle.
 */
export function withFootprint(piece: CustomPiece, footprint: Footprint, size: CanvasSize, clock: Clock): PieceResult {
  if (!isFootprint(footprint)) return fail([`the footprint must be whole tiles from 1 by 1 to ${MAX_FOOTPRINT} by ${MAX_FOOTPRINT}`]);
  const grid = resizeToFootprint(gridOf(piece), footprint, size);
  return validatePiece({ ...piece, footprint: { w: footprint.w, h: footprint.h }, art: artFromGrid(grid, size), updatedAtMs: clock.now() });
}

/** The simulation's definition of a piece: id, footprint and behaviour. The art stays with the app. */
export function toCustomKind(piece: CustomPiece): CustomKindDefinition {
  const def: CustomKindDefinition = {
    id: piece.id,
    title: piece.title,
    description: piece.description,
    category: piece.category,
    footprint: { w: piece.footprint.w, h: piece.footprint.h },
    blocksMovement: piece.blocksMovement,
    build: piece.build.instant ? { instant: true } : { instant: false, cost: { ...piece.build.cost }, workSeconds: piece.build.workSeconds },
  };
  return piece.tags.length > 0 ? { ...def, tags: [...piece.tags] } : def;
}

export type PieceResult = { readonly ok: true; readonly piece: CustomPiece } | { readonly ok: false; readonly problems: readonly string[]; readonly message: string };

export interface ValidateOptions {
  /** Materials villagers can bring; defaults to the sim's stock items. */
  readonly items?: Registry<{ id: string }>;
}

let defaultItems: Registry<{ id: string }> | undefined;

/**
 * Checks anything (a piece being edited, a file from someone else) and returns a clean piece
 * built only from known fields, or every problem in one readable message. Never trusts the input:
 * unknown fields are dropped, sizes and strings are capped, ids must be in the custom namespace.
 */
export function validatePiece(value: unknown, options: ValidateOptions = {}): PieceResult {
  const problems: string[] = [];
  if (!isRecord(value)) return fail(['a piece must be a JSON object']);
  if (value['format'] !== PIECE_FORMAT) problems.push(`the format must be "${PIECE_FORMAT}"`);
  if (value['version'] !== PIECE_VERSION) problems.push(`the version must be ${PIECE_VERSION} (got ${JSON.stringify(value['version'])})`);

  const footprint = value['footprint'];
  const footprintOk = isFootprint(footprint);
  if (!footprintOk) problems.push(`the footprint must be whole tiles from 1 by 1 to ${MAX_FOOTPRINT} by ${MAX_FOOTPRINT} (the kit has no canvases beyond that)`);

  const build = readBuild(value['build'], problems);
  const tags = Array.isArray(value['tags']) ? value['tags'] : value['tags'] === undefined ? [] : null;
  if (tags === null) problems.push('tags must be a list of words');
  const def = {
    id: value['id'],
    title: typeof value['title'] === 'string' ? value['title'] : '',
    description: typeof value['description'] === 'string' ? value['description'] : '',
    category: value['category'],
    footprint: footprintOk ? { w: footprint.w, h: footprint.h } : { w: 0, h: 0 },
    blocksMovement: value['blocksMovement'],
    build: build ?? { instant: true },
    tags: (tags ?? []).slice(0, MAX_TAGS + 1),
  } as CustomKindDefinition;
  defaultItems ??= createDefaultKinds().items;
  for (const p of validateCustomKind(def, options.items ?? defaultItems)) {
    // The sim checks the footprint against its own, larger limit; the kit's is reported above.
    if (!p.startsWith('the footprint')) problems.push(p);
  }
  const art = readArt(value['art'], footprintOk ? footprint : undefined, problems);
  const provenance = readProvenance(value['provenance'], problems);
  const created = value['createdAtMs'];
  const updated = value['updatedAtMs'];
  if (typeof created !== 'number' || !Number.isFinite(created) || created < 0) problems.push('createdAtMs must be a time in milliseconds');
  if (typeof updated !== 'number' || !Number.isFinite(updated) || updated < 0) problems.push('updatedAtMs must be a time in milliseconds');
  else if (typeof created === 'number' && updated < created) problems.push('updatedAtMs must not be before createdAtMs');

  if (problems.length > 0 || art === undefined || provenance === undefined || build === undefined) return fail(problems.length > 0 ? problems : ['the piece is incomplete']);
  return {
    ok: true,
    piece: {
      format: PIECE_FORMAT,
      version: PIECE_VERSION,
      id: def.id,
      title: def.title,
      description: def.description,
      category: def.category,
      footprint: def.footprint,
      blocksMovement: def.blocksMovement,
      build,
      tags: (tags ?? []).map(String),
      art,
      provenance,
      createdAtMs: created as number,
      updatedAtMs: updated as number,
    },
  };
}

function readBuild(raw: unknown, problems: string[]): BuildSpec | undefined {
  if (!isRecord(raw) || typeof raw['instant'] !== 'boolean') {
    problems.push('build must say whether it is instant');
    return undefined;
  }
  if (raw['instant']) return { instant: true };
  const cost: Record<string, number> = {};
  if (!isRecord(raw['cost'])) problems.push('a built piece needs a cost (materials and amounts)');
  else {
    const entries = Object.entries(raw['cost']);
    if (entries.length > 8) problems.push('a cost lists at most 8 materials');
    for (const [k, v] of entries.slice(0, 8)) {
      if (typeof v === 'number') cost[k] = v;
      else problems.push(`the amount of ${k} must be a number`);
    }
  }
  const work = raw['workSeconds'];
  if (typeof work !== 'number') {
    problems.push('a built piece needs workSeconds');
    return undefined;
  }
  return { instant: false, cost, workSeconds: work };
}

function readArt(raw: unknown, footprint: Footprint | undefined, problems: string[]): PieceArt | undefined {
  if (!isRecord(raw)) {
    problems.push('the art is missing');
    return undefined;
  }
  const before = problems.length;
  if (raw['palette'] !== MASTER_PALETTE.id) problems.push(`the art must use the palette "${MASTER_PALETTE.id}" (got ${JSON.stringify(raw['palette'])})`);
  const size = raw['size'];
  if (typeof size !== 'string' || !(CANVAS_SIZES as readonly string[]).includes(size)) {
    problems.push(`the art size must be one of ${CANVAS_SIZES.join(', ')}`);
    return undefined;
  }
  const canvasSize = size as CanvasSize;
  const rows = raw['rows'];
  if (!Array.isArray(rows) || rows.some((r) => typeof r !== 'string')) {
    problems.push('the art rows must be a list of strings');
    return undefined;
  }
  if (footprint !== undefined) {
    const c = canvasFor(footprint, canvasSize);
    if (raw['width'] !== c.width || raw['height'] !== c.height) problems.push(`a ${footprintLabel(footprint)} ${canvasSize} canvas is ${c.width}x${c.height}, but the art says ${String(raw['width'])}x${String(raw['height'])}`);
    if (rows.length !== c.height) problems.push(`the art has ${rows.length} rows; a ${footprintLabel(footprint)} ${canvasSize} canvas has ${c.height}`);
    else {
      const decoded = decodeRows(rows as string[]);
      if (!decoded.ok) problems.push(...decoded.problems.slice(0, 5).map((p) => `art ${p}`));
      else if (decoded.grid.width !== c.width) problems.push(`the art rows are ${decoded.grid.width} wide; a ${footprintLabel(footprint)} canvas is ${c.width}`);
    }
    const anchor = raw['anchor'];
    if (!isRecord(anchor) || anchor['x'] !== c.anchor.x || anchor['y'] !== c.anchor.y || raw['sortY'] !== c.sortY) {
      problems.push(`the anchor must be (${c.anchor.x}, ${c.anchor.y}) with sortY ${c.sortY}, by the kit's rules`);
    }
    if (problems.length > before) return undefined;
    return { palette: MASTER_PALETTE.id, size: canvasSize, width: c.width, height: c.height, anchor: { ...c.anchor }, sortY: c.sortY, rows: [...(rows as string[])] };
  }
  return undefined;
}

function readProvenance(raw: unknown, problems: string[]): Provenance | undefined {
  if (!isRecord(raw)) {
    problems.push('the provenance (how the piece was made) is missing');
    return undefined;
  }
  const text = (key: string, max: number, required: boolean): string | undefined => {
    const v = raw[key];
    if (v === undefined && !required) return undefined;
    if (typeof v !== 'string' || v.length > max || (required && v.trim() === '')) {
      problems.push(`provenance.${key} must be text of 1 to ${max} characters`);
      return undefined;
    }
    return v;
  };
  switch (raw['kind']) {
    case 'drawn':
      return { kind: 'drawn' };
    case 'imported': {
      const share = raw['changedShare'];
      const fileName = text('fileName', MAX_LABEL_LENGTH, false);
      if (typeof share !== 'number' || !(share >= 0 && share <= 1)) {
        problems.push('provenance.changedShare must be a share from 0 to 1');
        return undefined;
      }
      return fileName !== undefined ? { kind: 'imported', fileName, changedShare: share } : { kind: 'imported', changedShare: share };
    }
    case 'generated': {
      const request = text('request', MAX_REQUEST_LENGTH, true);
      if (raw['artist'] === 'procedural') {
        const archetype = text('archetype', 40, true);
        const seed = raw['seed'];
        if (typeof seed !== 'number' || !Number.isInteger(seed)) problems.push('provenance.seed must be a whole number');
        if (request === undefined || archetype === undefined || typeof seed !== 'number' || !Number.isInteger(seed)) return undefined;
        return { kind: 'generated', artist: 'procedural', archetype, request, seed };
      }
      if (raw['artist'] === 'model') {
        const model = text('model', MAX_LABEL_LENGTH, true);
        if (request === undefined || model === undefined) return undefined;
        return { kind: 'generated', artist: 'model', model, request };
      }
      problems.push('provenance.artist must be "procedural" or "model"');
      return undefined;
    }
    default:
      problems.push('provenance.kind must be "drawn", "imported" or "generated"');
      return undefined;
  }
}

function fail(problems: readonly string[]): { ok: false; problems: readonly string[]; message: string } {
  return { ok: false, problems, message: `This piece is not valid: ${problems.join('; ')}.` };
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
