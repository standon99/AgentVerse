import type { Clock } from '@agent-village/director';
import { MAX_TITLE_LENGTH, pieceIdFor, validatePiece, withDetails, type CustomPiece } from '../piece/piece.js';

export type LibraryResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

/**
 * Where the user's pieces live. The app keeps them in its data folder (never the repository);
 * tests and the browser preview keep them in memory. Asynchronous throughout, so a file-backed or
 * IPC-backed library fits the same interface. Every piece going in is validated.
 */
export interface PieceLibrary {
  /** Every piece, most recently changed first. */
  list(): Promise<readonly CustomPiece[]>;
  get(id: string): Promise<CustomPiece | undefined>;
  /** Adds a piece or replaces the one with the same id. */
  save(piece: CustomPiece): Promise<LibraryResult<CustomPiece>>;
  /** True when something was deleted. Pieces already placed in a world become placeholders there (the sim reports them). */
  delete(id: string): Promise<boolean>;
  /** A copy under a new id, titled "<title> copy" unless a title is given. */
  duplicate(id: string, title?: string): Promise<LibraryResult<CustomPiece>>;
  /** Changes the title only: the id stays, so pieces already on the map keep working. */
  rename(id: string, title: string): Promise<LibraryResult<CustomPiece>>;
}

/** A library held in memory. Used by tests and by the browser preview, which has no data folder. */
export class InMemoryPieceLibrary implements PieceLibrary {
  private readonly pieces = new Map<string, CustomPiece>();
  private readonly clock: Clock;

  constructor(clock: Clock, initial: readonly CustomPiece[] = []) {
    this.clock = clock;
    for (const p of initial) this.pieces.set(p.id, p);
  }

  /** Synchronous lookup for artists choosing fresh ids. */
  has(id: string): boolean {
    return this.pieces.has(id);
  }

  async list(): Promise<readonly CustomPiece[]> {
    return [...this.pieces.values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<CustomPiece | undefined> {
    return this.pieces.get(id);
  }

  async save(piece: CustomPiece): Promise<LibraryResult<CustomPiece>> {
    const checked = validatePiece(piece);
    if (!checked.ok) return { ok: false, message: checked.message };
    this.pieces.set(checked.piece.id, checked.piece);
    return { ok: true, value: checked.piece };
  }

  async delete(id: string): Promise<boolean> {
    return this.pieces.delete(id);
  }

  async duplicate(id: string, title?: string): Promise<LibraryResult<CustomPiece>> {
    const source = this.pieces.get(id);
    if (source === undefined) return { ok: false, message: `There is no piece "${id}".` };
    const newTitle = (title ?? `${source.title.slice(0, MAX_TITLE_LENGTH - 5)} copy`).trim();
    const now = this.clock.now();
    const copy = validatePiece({ ...source, id: pieceIdFor(newTitle, (x) => this.pieces.has(x)), title: newTitle, createdAtMs: now, updatedAtMs: now });
    if (!copy.ok) return { ok: false, message: copy.message };
    this.pieces.set(copy.piece.id, copy.piece);
    return { ok: true, value: copy.piece };
  }

  async rename(id: string, title: string): Promise<LibraryResult<CustomPiece>> {
    const source = this.pieces.get(id);
    if (source === undefined) return { ok: false, message: `There is no piece "${id}".` };
    const renamed = withDetails(source, { title: title.trim() }, this.clock);
    if (!renamed.ok) return { ok: false, message: renamed.message };
    this.pieces.set(id, renamed.piece);
    return { ok: true, value: renamed.piece };
  }
}
