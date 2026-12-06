import { SeededRandom } from '@agent-village/sim';
import type { Clock } from '@agent-village/director';
import { canvasFor, footprintLabel, isFootprint, type CanvasSize, type Footprint } from '../../kit/conventions.js';
import { checkConventions, type ConventionIssue } from '../../grid/check.js';
import { createPiece, MAX_DESCRIPTION_LENGTH, MAX_REQUEST_LENGTH, MAX_TITLE_LENGTH, pieceIdFor, type CustomPiece } from '../../piece/piece.js';
import { capitalise, type Archetype } from './archetype.js';
import { KEEP, TENT, TOWER } from './structures.js';
import { CART, CRATES, FLAG, LAMP, SIGNPOST } from './props.js';
import { FOUNTAIN, STATUE, TREE } from './landmarks.js';
import { Painter } from './painter.js';
import { parseRequest, type MatchKind } from './request.js';

/** Every archetype, most specific first. */
export const ARCHETYPES: readonly Archetype[] = [FLAG, SIGNPOST, TOWER, KEEP, STATUE, TENT, FOUNTAIN, CRATES, CART, TREE, LAMP];

/** What to draw. Only `text` is needed; the rest overrides what the text implies. */
export interface ArtRequest {
  /** A short description: "a red flag on a stone tower". */
  readonly text: string;
  /** Same text and seed, same piece; another seed, another take. Default 1. */
  readonly seed?: number;
  readonly footprint?: Footprint;
  readonly size?: CanvasSize;
  /** Defaults to a title made from the text. */
  readonly title?: string;
  /** Defaults to an id made from the title, unique against `isTaken`. */
  readonly id?: string;
}

export type ProceduralResult =
  | {
      readonly ok: true;
      readonly piece: CustomPiece;
      readonly archetype: string;
      readonly match: MatchKind;
      /** Set when the request was not drawn exactly as asked: said to the user (and the orchestrator). */
      readonly note?: string;
      readonly issues: readonly ConventionIssue[];
    }
  | { readonly ok: false; readonly message: string };

export interface ProceduralArtistDeps {
  readonly clock: Clock;
  readonly archetypes?: readonly Archetype[];
  /** So generated ids do not collide with pieces already in the library. */
  readonly isTaken?: (id: string) => boolean;
}

/**
 * Draws pieces without any model: picks an archetype from the request's words and paints it with
 * the kit's palette and conventions, varied by a seed. Works offline, costs nothing, and is how
 * the scripted orchestrator makes things.
 */
export class ProceduralArtist {
  readonly label = 'procedural';
  private readonly clock: Clock;
  private readonly archetypes: readonly Archetype[];
  private readonly isTaken: (id: string) => boolean;

  constructor(deps: ProceduralArtistDeps) {
    this.clock = deps.clock;
    this.archetypes = deps.archetypes ?? ARCHETYPES;
    this.isTaken = deps.isTaken ?? (() => false);
  }

  /** What can be drawn, for help text and for the orchestrator's prompt. */
  catalogue(): { id: string; name: string; footprints: string[]; examples: string[] }[] {
    return this.archetypes.map((a) => ({ id: a.id, name: a.name, footprints: a.footprints.map(footprintLabel), examples: a.keywords.slice(0, 5) }));
  }

  draw(request: ArtRequest): ProceduralResult {
    const text = request.text.trim().slice(0, MAX_REQUEST_LENGTH);
    if (text === '') return { ok: false, message: 'Say what to draw, for example "a red flag" or "a stone tower".' };
    const seed = request.seed ?? 1;
    if (!Number.isInteger(seed)) return { ok: false, message: 'The seed must be a whole number.' };
    const fallback = this.archetypes.find((a) => a.id === 'statue') ?? this.archetypes[0];
    if (fallback === undefined) return { ok: false, message: 'No archetypes are available.' };
    const parsed = parseRequest(text, this.archetypes, request.footprint !== undefined && request.footprint.w >= 3 ? (this.archetypes.find((a) => a.id === 'keep') ?? fallback) : fallback);
    const arch = parsed.archetype;
    const notes: string[] = [];
    if (parsed.match === 'related') notes.push(`There is no drawing for "${parsed.word ?? text}" yet; drew the nearest thing, a ${arch.name.toLowerCase()}.`);
    if (parsed.match === 'similar') notes.push(`Read "${parsed.word ?? ''}" as a ${arch.name.toLowerCase()}.`);
    if (parsed.match === 'default') notes.push(`Nothing in "${text}" matches what can be drawn without a model; drew a ${arch.name.toLowerCase()} instead.`);

    const asked = request.footprint ?? parsed.footprint;
    const footprint = chooseFootprint(arch, asked, parsed.style.scale);
    if (asked !== undefined && (asked.w !== footprint.w || asked.h !== footprint.h)) notes.push(`A ${arch.name.toLowerCase()} is drawn at ${arch.footprints.map(footprintLabel).join(', ')}; used ${footprintLabel(footprint)} instead of ${isFootprint(asked) ? footprintLabel(asked) : 'the size asked for'}.`);
    const size = request.size ?? arch.canvasSize(footprint, parsed.style);
    const canvas = canvasFor(footprint, size);

    // The same words and seed always draw the same piece; the footprint and size are part of it.
    const rng = new SeededRandom(`${tokenKey(text)}|${seed}|${footprintLabel(footprint)}|${size}`);
    const painter = new Painter(canvas.width, canvas.height);
    const drawn = arch.draw(painter, { rng, footprint, width: canvas.width, height: canvas.height, ground: canvas.height - 2, style: parsed.style });
    const grid = painter.toGrid();

    const title = (request.title ?? (parsed.match === 'named' ? titleFromText(text) : undefined) ?? capitalise(drawn.noun)).slice(0, MAX_TITLE_LENGTH).trim();
    const description = fitDescription(drawn.description);
    const result = createPiece(
      {
        id: request.id ?? pieceIdFor(title, this.isTaken),
        title,
        description,
        category: arch.category,
        footprint,
        size,
        grid,
        blocksMovement: arch.blocksMovement(footprint),
        build: arch.build(footprint, parsed.style),
        tags: [...arch.tags],
        provenance: { kind: 'generated', artist: 'procedural', archetype: arch.id, request: text, seed },
      },
      this.clock,
    );
    if (!result.ok) return { ok: false, message: result.message };
    const piece = result.piece;
    return { ok: true, piece, archetype: arch.id, match: parsed.match, ...(notes.length > 0 ? { note: notes.join(' ') } : {}), issues: checkConventions(grid, { footprint, size }) };
  }
}

function chooseFootprint(arch: Archetype, asked: Footprint | undefined, scale: 'small' | 'normal' | 'big'): Footprint {
  const list = arch.footprints;
  if (asked !== undefined) {
    const exact = list.find((f) => f.w === asked.w && f.h === asked.h);
    if (exact !== undefined) return exact;
    const area = asked.w * asked.h;
    return [...list].sort((a, b) => Math.abs(a.w * a.h - area) - Math.abs(b.w * b.h - area) || Math.abs(a.w - asked.w) - Math.abs(b.w - asked.w))[0] ?? arch.defaultFootprint;
  }
  const byArea = [...list].sort((a, b) => a.w * a.h - b.w * b.h);
  if (scale === 'small') return byArea[0] ?? arch.defaultFootprint;
  if (scale === 'big') return byArea[byArea.length - 1] ?? arch.defaultFootprint;
  return arch.defaultFootprint;
}

/** The request as a canonical key: lower case, words only, so "A red flag!" and "a red flag" draw alike. */
function tokenKey(text: string): string {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).join(' ');
}

const LEADING = /^(?:(?:please|can you|could you|i want|i'd like|give me|make me|draw me|make|draw|build|create|paint|add|place|put|us|me|a|an|the|some)\s+)+/i;

/** "please draw a red flag on a stone tower" -> "Red flag on a stone tower", when it fits a title. */
export function titleFromText(text: string): string | undefined {
  const cleaned = text.trim().replace(/[.!?]+$/g, '').replace(LEADING, '').replace(/\s+/g, ' ');
  if (cleaned === '' || cleaned.length > MAX_TITLE_LENGTH || !/^[\p{L}\p{N} ,'&-]+$/u.test(cleaned)) return undefined;
  return capitalise(cleaned);
}

function fitDescription(raw: string): string {
  // Templates write "a" before words chosen at random; fix the article before vowels.
  const text = raw.replace(/\b([Aa]) (?=[aeiou])/g, '$1n ').replace(/\s+/g, ' ');
  if (text.length <= MAX_DESCRIPTION_LENGTH) return text;
  const cut = text.slice(0, MAX_DESCRIPTION_LENGTH - 1);
  return `${cut.slice(0, cut.lastIndexOf(' '))}.`;
}
