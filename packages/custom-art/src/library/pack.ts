import { pieceIdFor, PIECE_FORMAT, validatePiece, isRecord, type CustomPiece } from '../piece/piece.js';
import type { PieceLibrary } from './library.js';

export const PACK_FORMAT = 'agent-village.custom-art-pack';
export const PACK_VERSION = 1;

/**
 * Limits on anything imported. A shared file is never trusted: these bound the work and memory
 * an import can cost, whatever is in it. The largest legitimate piece (4x4 tall) is about 30 KB.
 */
export const IMPORT_LIMITS = {
  maxChars: 8_000_000,
  maxPieces: 200,
  maxNameLength: 80,
} as const;

export interface PieceLimits {
  readonly maxChars?: number;
  readonly maxPieces?: number;
}

/** A named set of pieces in one JSON document, for sharing. */
export interface PiecePack {
  readonly format: typeof PACK_FORMAT;
  readonly version: typeof PACK_VERSION;
  readonly name: string;
  readonly pieces: readonly CustomPiece[];
}

/** A pack as text: pretty enough to read and diff, every art row on its own line. */
export function exportPack(name: string, pieces: readonly CustomPiece[]): string {
  const pack: PiecePack = { format: PACK_FORMAT, version: PACK_VERSION, name: name.trim().slice(0, IMPORT_LIMITS.maxNameLength) || 'Custom pieces', pieces };
  return JSON.stringify(pack, null, 1);
}

/** One piece as text: the piece's own JSON, which `importArt` also reads. */
export function exportPiece(piece: CustomPiece): string {
  return JSON.stringify(piece, null, 1);
}

export interface Rejected {
  /** Position in the file (0 for a single piece). */
  readonly index: number;
  readonly id?: string;
  readonly message: string;
}

export type ImportArtResult =
  | { readonly ok: true; readonly name: string; readonly pieces: readonly CustomPiece[]; readonly rejected: readonly Rejected[] }
  | { readonly ok: false; readonly message: string; readonly rejected: readonly Rejected[] };

/**
 * Reads a shared file: one piece or a pack. Every piece is validated as if typed by a stranger
 * (ids must be in the custom namespace, art must be on the palette and the kit's canvas, strings
 * are capped, unknown fields are dropped). Good pieces come back even when others are rejected,
 * with a reason for each rejection.
 */
export function importArt(text: string, limits: PieceLimits = {}): ImportArtResult {
  const maxChars = limits.maxChars ?? IMPORT_LIMITS.maxChars;
  const maxPieces = limits.maxPieces ?? IMPORT_LIMITS.maxPieces;
  if (typeof text !== 'string') return { ok: false, message: 'The file is not text.', rejected: [] };
  if (text.length > maxChars) return { ok: false, message: `The file is ${Math.round(text.length / 1000)} KB; files up to ${Math.round(maxChars / 1000)} KB can be imported.`, rejected: [] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, message: 'The file is not JSON, so it is not a piece or a pack.', rejected: [] };
  }
  if (!isRecord(value)) return { ok: false, message: 'The file is not a piece or a pack.', rejected: [] };

  let name: string;
  let raw: unknown[];
  if (value['format'] === PIECE_FORMAT) {
    name = typeof value['title'] === 'string' ? value['title'].slice(0, IMPORT_LIMITS.maxNameLength) : 'Piece';
    raw = [value];
  } else if (value['format'] === PACK_FORMAT) {
    if (value['version'] !== PACK_VERSION) return { ok: false, message: `This pack is version ${JSON.stringify(value['version'])}; this app reads version ${PACK_VERSION}.`, rejected: [] };
    if (!Array.isArray(value['pieces'])) return { ok: false, message: 'The pack has no list of pieces.', rejected: [] };
    if (value['pieces'].length > maxPieces) return { ok: false, message: `The pack has ${value['pieces'].length} pieces; packs of up to ${maxPieces} can be imported.`, rejected: [] };
    name = typeof value['name'] === 'string' && value['name'].trim() !== '' ? value['name'].trim().slice(0, IMPORT_LIMITS.maxNameLength) : 'Custom pieces';
    raw = value['pieces'];
  } else {
    return { ok: false, message: `The file is not a piece or a pack (its format should be "${PIECE_FORMAT}" or "${PACK_FORMAT}").`, rejected: [] };
  }

  const pieces: CustomPiece[] = [];
  const rejected: Rejected[] = [];
  const seen = new Set<string>();
  raw.forEach((item, index) => {
    const id = isRecord(item) && typeof item['id'] === 'string' ? item['id'].slice(0, 60) : undefined;
    const checked = validatePiece(item);
    if (!checked.ok) {
      rejected.push({ index, ...(id !== undefined ? { id } : {}), message: checked.message });
      return;
    }
    if (seen.has(checked.piece.id)) {
      rejected.push({ index, id: checked.piece.id, message: `Another piece in this file already has the id "${checked.piece.id}".` });
      return;
    }
    seen.add(checked.piece.id);
    pieces.push(checked.piece);
  });
  if (pieces.length === 0) {
    const first = rejected[0]?.message ?? 'The file holds no pieces.';
    return { ok: false, message: rejected.length > 1 ? `None of the ${rejected.length} pieces could be imported. The first: ${first}` : first, rejected };
  }
  return { ok: true, name, pieces, rejected };
}

export type Conflict = 'skip' | 'replace' | 'rename';

export interface AddOutcome {
  readonly id: string;
  readonly title: string;
  readonly status: 'added' | 'replaced' | 'renamed' | 'skipped' | 'failed';
  /** For `renamed`: the id it was saved under. */
  readonly savedAs?: string;
  readonly message?: string;
}

/**
 * Puts imported pieces in a library. When an id is already taken: `skip` leaves the library's
 * piece, `replace` overwrites it (pieces on the map change look), `rename` saves the import under a
 * fresh id (the default: nothing the user has is changed).
 */
export async function addToLibrary(library: PieceLibrary, pieces: readonly CustomPiece[], conflict: Conflict = 'rename'): Promise<AddOutcome[]> {
  const taken = new Set((await library.list()).map((p) => p.id));
  const out: AddOutcome[] = [];
  for (const piece of pieces) {
    const exists = taken.has(piece.id);
    if (exists && conflict === 'skip') {
      out.push({ id: piece.id, title: piece.title, status: 'skipped' });
      continue;
    }
    const target = exists && conflict === 'rename' ? { ...piece, id: pieceIdFor(piece.title, (id) => taken.has(id)) } : piece;
    const saved = await library.save(target);
    if (!saved.ok) {
      out.push({ id: piece.id, title: piece.title, status: 'failed', message: saved.message });
      continue;
    }
    taken.add(target.id);
    out.push({ id: piece.id, title: piece.title, status: !exists ? 'added' : conflict === 'replace' ? 'replaced' : 'renamed', ...(target.id !== piece.id ? { savedAs: target.id } : {}) });
  }
  return out;
}
