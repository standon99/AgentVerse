import { claudeModelIds } from '@agentverse/protocol';
import { addUsage, NO_USAGE, type Clock, type ModelPrice, type TokenUsage } from '@agentverse/director';
import { canvasFor, footprintLabel, isFootprint, type CanvasSize, type Footprint } from '../../kit/conventions.js';
import type { ConventionIssue } from '../../grid/check.js';
import { createPiece, MAX_REQUEST_LENGTH, MAX_TITLE_LENGTH, pieceIdFor, type BuildSpec, type CustomPiece } from '../../piece/piece.js';
import type { PlaceableCategory } from '@agentverse/sim';
import { ARCHETYPES, titleFromText } from '../procedural/procedural-artist.js';
import { parseRequest } from '../procedural/request.js';
import { artReplySchema, buildArtSystem, buildArtUserText, estimateTokens } from './prompt.js';
import { readArtReply, type Repair } from './reply.js';
import { scoreArt } from './score.js';
import type { ArtFailureKind, ChatMessage, TextModel } from './text-model.js';

/** US dollars per million tokens, as data; re-check against the provider's list prices before relying on them. */
export const ART_PRICES: { readonly checked: string; readonly source: string; readonly prices: Readonly<Record<string, ModelPrice>> } = {
  checked: '2026-12-06',
  source: 'Anthropic model reference bundled with the claude-api skill (Claude Opus 5.5: $4 in / $20 out per MTok, cache reads $0.20; 5-minute cache writes 1.25x input)',
  prices: {
    [claudeModelIds.opus]: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    [claudeModelIds.sonnet]: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    [claudeModelIds.haiku]: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    local: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
};

export function costOf(usage: TokenUsage, price: ModelPrice | undefined): number | null {
  if (price === undefined) return null;
  return (usage.inputTokens * price.input + usage.outputTokens * price.output + usage.cacheReadTokens * price.cacheRead + usage.cacheWriteTokens * price.cacheWrite) / 1_000_000;
}

/** What to draw with a model. Only `text` is needed. */
export interface ModelArtRequest {
  readonly text: string;
  readonly footprint?: Footprint;
  readonly size?: CanvasSize;
  /** Override the model's title. */
  readonly title?: string;
  readonly id?: string;
  /** How the simulation treats it; by default taken from the nearest archetype the words name. */
  readonly category?: PlaceableCategory;
  readonly blocksMovement?: boolean;
  readonly build?: BuildSpec;
  readonly tags?: readonly string[];
}

export type ModelDrawResult =
  | {
      readonly ok: true;
      readonly piece: CustomPiece;
      /** What was fixed in the reply (the UI shows these under the picture). */
      readonly repairs: readonly Repair[];
      /** What the checks still find in the piece returned (hints included). */
      readonly issues: readonly ConventionIssue[];
      /** True when the second attempt was needed. */
      readonly retried: boolean;
      readonly usage: TokenUsage;
      readonly calls: number;
      /** Estimated from list prices; null for a model without a known price. */
      readonly costUsd: number | null;
    }
  | { readonly ok: false; readonly kind: ArtFailureKind; readonly message: string; readonly usage: TokenUsage; readonly calls: number; readonly costUsd: number | null };

export interface ModelArtistDeps {
  readonly model: TextModel;
  readonly clock: Clock;
  readonly isTaken?: (id: string) => boolean;
  readonly prices?: Readonly<Record<string, ModelPrice>>;
  /** Tokens allowed for thinking before the rows; added to the reply's own size. Default 16000. */
  readonly thinkingTokens?: number;
}

/** Characters of reply for a canvas: the rows with their quotes and commas, plus the title, description and braces. */
export function expectedReplyChars(width: number, height: number): number {
  return height * (width + 3) + 320;
}

/**
 * Draws a piece by asking a language model for a palette-index grid. One request; when the reply
 * is unusable or scores badly, one more, in the same conversation, telling the model exactly what
 * was wrong. Never throws: every failure is a result with a readable message and the usage spent.
 */
export class ModelArtist {
  private readonly model: TextModel;
  private readonly clock: Clock;
  private readonly isTaken: (id: string) => boolean;
  private readonly prices: Readonly<Record<string, ModelPrice>>;
  private readonly thinkingTokens: number;
  private readonly system = buildArtSystem();

  constructor(deps: ModelArtistDeps) {
    this.model = deps.model;
    this.clock = deps.clock;
    this.isTaken = deps.isTaken ?? (() => false);
    this.prices = deps.prices ?? ART_PRICES.prices;
    this.thinkingTokens = deps.thinkingTokens ?? 16_000;
  }

  get label(): string {
    return this.model.label;
  }

  /** The stable instructions sent with every request (palette, conventions, examples). */
  get systemText(): string {
    return this.system;
  }

  async draw(request: ModelArtRequest): Promise<ModelDrawResult> {
    const text = request.text.trim().slice(0, MAX_REQUEST_LENGTH);
    let usage = NO_USAGE;
    let calls = 0;
    const failed = (kind: ArtFailureKind, message: string): ModelDrawResult => ({ ok: false, kind, message, usage, calls, costUsd: costOf(usage, this.prices[this.model.priceKey]) });
    if (text === '') return failed('bad_request', 'Say what to draw, for example "a red flag" or "a stone tower".');
    if (request.footprint !== undefined && !isFootprint(request.footprint)) return failed('bad_request', 'Choose a footprint from 1 by 1 to 4 by 4.');

    // The procedural artist's reading of the words decides the defaults: footprint, canvas and how the sim treats it.
    const fallback = ARCHETYPES.find((a) => a.id === 'statue') ?? ARCHETYPES[0];
    if (fallback === undefined) return failed('unknown', 'No archetypes are available.');
    const parsed = parseRequest(text, ARCHETYPES, fallback);
    const named = parsed.match === 'named' || parsed.match === 'related';
    const footprint = request.footprint ?? parsed.footprint ?? (named ? parsed.archetype.defaultFootprint : { w: 1, h: 1 });
    if (!isFootprint(footprint)) return failed('bad_request', `The kit has canvases up to 4 by 4; ${footprintLabel(footprint)} is too big.`);
    const size = request.size ?? (named ? parsed.archetype.canvasSize(footprint, parsed.style) : 'standard');
    const canvas = canvasFor(footprint, size);
    const schema = artReplySchema(canvas.width, canvas.height);
    const maxOutputTokens = Math.min(64_000, this.thinkingTokens + Math.ceil((expectedReplyChars(canvas.width, canvas.height) / 2.5) * 1.5));

    const messages: ChatMessage[] = [{ role: 'user', content: buildArtUserText(text, footprint, size) }];
    let best: { grid: Parameters<typeof scoreArt>[0]; title: string; description: string; repairs: readonly Repair[]; bad: number; issues: readonly ConventionIssue[] } | null = null;
    let lastProblem = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await this.model.complete({ system: this.system, messages, schema, schemaName: 'pixel_art_piece', maxOutputTokens });
      // A request that never left (no key) is not a call.
      if (reply.ok || reply.kind !== 'no_key') calls++;
      usage = addUsage(usage, reply.usage);
      if (!reply.ok) {
        if (best !== null) break;
        return failed(reply.kind, reply.message);
      }
      const read = readArtReply(reply.text, canvas.width, canvas.height);
      let feedback: string[];
      if (!read.ok) {
        lastProblem = read.problems.join('; ');
        feedback = [`The reply could not be read as a picture: ${lastProblem}.`];
      } else {
        const score = scoreArt(read.grid, footprint, size);
        const candidate = { grid: read.grid, title: read.title, description: read.description, repairs: read.repairs, bad: score.bad.length, issues: score.issues };
        if (best === null || candidate.bad <= best.bad) best = candidate;
        if (score.bad.length === 0) break;
        feedback = [...score.bad.map((i) => i.message), ...read.repairs.filter((r) => r.code === 'row_count' || r.code === 'row_length' || r.code === 'unknown_chars').map((r) => r.message)];
      }
      if (attempt === 0) {
        messages.push({ role: 'assistant', content: reply.text.slice(0, 200_000) });
        messages.push({ role: 'user', content: `That drawing has problems:\n${feedback.map((f) => `- ${f}`).join('\n')}\nDraw the whole piece again on the same ${canvas.width} by ${canvas.height} canvas, fixing them, and reply with the complete JSON object.` });
      }
    }
    if (best === null) return failed('invalid_reply', `The model's reply could not be read as a picture twice: ${lastProblem}`);
    if (best.grid.opaqueCount() === 0) return failed('invalid_reply', 'The model drew nothing (every pixel transparent), twice.');

    const defaults = named ? parsed.archetype : undefined;
    const title = (request.title ?? (best.title !== '' ? best.title : undefined) ?? titleFromText(text) ?? 'Custom piece').slice(0, MAX_TITLE_LENGTH).trim();
    const description = best.description !== '' ? best.description : `A ${text.slice(0, 120)}.`;
    const created = createPiece(
      {
        id: request.id ?? pieceIdFor(title, this.isTaken),
        title,
        description,
        category: request.category ?? defaults?.category ?? 'decoration',
        footprint,
        size,
        grid: best.grid,
        ...(request.blocksMovement !== undefined ? { blocksMovement: request.blocksMovement } : defaults !== undefined ? { blocksMovement: defaults.blocksMovement(footprint) } : {}),
        build: request.build ?? defaults?.build(footprint, parsed.style) ?? { instant: true },
        tags: request.tags ?? defaults?.tags ?? [],
        provenance: { kind: 'generated', artist: 'model', model: this.model.label, request: text },
      },
      this.clock,
    );
    if (!created.ok) return failed('invalid_reply', created.message);
    return { ok: true, piece: created.piece, repairs: best.repairs, issues: best.issues, retried: calls > 1, usage, calls, costUsd: costOf(usage, this.prices[this.model.priceKey]) };
  }

  /** Prompt and reply sizes for a canvas, measured on the real prompt, for the "ask for a piece" dialog. */
  estimate(footprint: Footprint, size: CanvasSize): DrawEstimate {
    return estimateDraw(this.system, footprint, size, this.prices[this.model.priceKey], this.thinkingTokens);
  }
}

export interface DrawEstimate {
  readonly canvas: { readonly width: number; readonly height: number };
  readonly systemChars: number;
  readonly userChars: number;
  readonly promptTokens: number;
  readonly replyChars: number;
  readonly replyTokens: number;
  /** Thinking spent before the rows; varies widely with the request and effort. */
  readonly thinkingTokens: { readonly low: number; readonly high: number };
  /** One attempt, cache already warm (a second piece in a session) and cold (the first). Null without a price. */
  readonly costUsd: { readonly low: number; readonly high: number; readonly coldExtra: number } | null;
}

/**
 * Sizes for one drawing request, measured on the actual prompt text, with token counts estimated
 * (no tokenizer runs offline). The cost range spans little to much thinking; a retry doubles it.
 */
export function estimateDraw(system: string, footprint: Footprint, size: CanvasSize, price: ModelPrice | undefined, thinkingCap = 16_000): DrawEstimate {
  const c = canvasFor(footprint, size);
  const user = buildArtUserText('a stone tower with a red flag', footprint, size);
  const systemTokens = estimateTokens(system);
  const userTokens = estimateTokens(user);
  const replyChars = expectedReplyChars(c.width, c.height);
  const replyTokens = Math.ceil(replyChars / 2.5);
  const thinking = { low: 1_000, high: Math.min(thinkingCap, 12_000) };
  const cost = (p: ModelPrice, thinkingTokens: number): number => (userTokens * p.input + systemTokens * p.cacheRead + (replyTokens + thinkingTokens) * p.output) / 1_000_000;
  return {
    canvas: { width: c.width, height: c.height },
    systemChars: system.length,
    userChars: user.length,
    promptTokens: systemTokens + userTokens,
    replyChars,
    replyTokens,
    thinkingTokens: thinking,
    costUsd: price === undefined ? null : { low: cost(price, thinking.low), high: cost(price, thinking.high), coldExtra: (systemTokens * (price.cacheWrite - price.cacheRead)) / 1_000_000 },
  };
}
