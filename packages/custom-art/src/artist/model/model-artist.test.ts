import { describe, expect, it } from 'vitest';
import { ManualTime, NO_USAGE } from '@agent-village/director';
import { canvasFor } from '../../kit/conventions.js';
import { exampleOnCanvas, WORKED_EXAMPLES } from '../../kit/examples.js';
import { encodeRows } from '../../grid/encoding.js';
import { gridOf } from '../../piece/piece.js';
import { ModelArtist } from './model-artist.js';
import { artReplySchema, buildArtSystem } from './prompt.js';
import type { TextModel, TextReply, TextRequest } from './text-model.js';

/** A model that answers from a script and records every request. No network. */
class ScriptedModel implements TextModel {
  readonly label = 'claude-opus-5-5';
  readonly priceKey = 'claude-opus-5-5';
  readonly sent: TextRequest[] = [];
  private readonly replies: TextReply[];

  constructor(replies: TextReply[]) {
    this.replies = replies;
  }

  async complete(request: TextRequest): Promise<TextReply> {
    this.sent.push(request);
    return this.replies.shift() ?? { ok: false, kind: 'unknown', message: 'no scripted reply', usage: NO_USAGE };
  }
}

const usage = { inputTokens: 800, outputTokens: 3_000, cacheReadTokens: 7_000, cacheWriteTokens: 0 };
const ok = (body: unknown): TextReply => ({ ok: true, text: typeof body === 'string' ? body : JSON.stringify(body), usage });

/** The kit's flag, a good 1x1 standard drawing. */
const flagRows = encodeRows(exampleOnCanvas(WORKED_EXAMPLES.find((e) => e.id === 'flag_pole') ?? (WORKED_EXAMPLES[0] as (typeof WORKED_EXAMPLES)[number])));
const good = { title: 'Red flag', description: 'A red flag on a pole; it marks the village green.', rows: flagRows, extraColours: [] };

function artist(model: TextModel): ModelArtist {
  return new ModelArtist({ model, clock: new ManualTime(5_000) });
}

describe('ModelArtist request', () => {
  it('sends the stable kit text as system, one user turn with the canvas, the reply schema and room for thinking', async () => {
    const model = new ScriptedModel([ok(good)]);
    await artist(model).draw({ text: 'a red flag' });
    const sent = model.sent[0];
    expect(sent?.system).toBe(buildArtSystem());
    expect(sent?.messages).toHaveLength(1);
    expect(sent?.messages[0]?.role).toBe('user');
    const user = sent?.messages[0]?.content ?? '';
    expect(user).toContain('Draw this piece: "a red flag"');
    expect(user).toContain('32 pixels wide and 64 pixels tall');
    expect(user).toContain('lowest outline pixels are on row 62');
    expect(user).toContain('column 16 of row 63');
    expect(user).toContain('exactly 64 strings of exactly 32 characters');
    expect(sent?.schema).toEqual(artReplySchema(32, 64));
    expect(sent?.schemaName).toBe('pixel_art_piece');
    expect(sent?.maxOutputTokens).toBeGreaterThan(16_000);
  });

  it('puts the palette with letters, the ramps, the conventions and three worked examples in the system text', () => {
    const system = buildArtSystem();
    expect(system).toContain('A #2b2511 outline, wood');
    expect(system).toContain('w #ebede9 highlight');
    expect(system).toContain('- stone: N O P Q R');
    expect(system).toContain('Light comes from the upper left');
    expect(system).toContain('Example: Flag on a pole. Footprint 1 by 1 tiles, canvas 32 wide and 64 tall.');
    expect(system).toContain('Example: Stone tower. Footprint 2 by 2 tiles, canvas 64 wide and 128 tall.');
    expect(system).toContain('Example: Market cart. Footprint 2 by 1 tiles, canvas 64 wide and 64 tall.');
    expect(system).toContain(flagRows[10]);
  });

  it('sizes the canvas from the words, or from what is asked', async () => {
    const model = new ScriptedModel([ok({ ...good, rows: Array.from({ length: 128 }, () => '.'.repeat(64)) })]);
    await artist(model).draw({ text: 'a stone tower' });
    expect(model.sent[0]?.messages[0]?.content).toContain('64 pixels wide and 128 pixels tall');
    const model2 = new ScriptedModel([]);
    await artist(model2).draw({ text: 'a castle', footprint: { w: 4, h: 4 }, size: 'standard' });
    expect(model2.sent[0]?.messages[0]?.content).toContain('128 pixels wide and 160 pixels tall');
  });
});

describe('ModelArtist replies', () => {
  it('turns a good reply into a piece, with provenance, the sim behaviour of the nearest archetype, usage and cost', async () => {
    const model = new ScriptedModel([ok(good)]);
    const result = await artist(model).draw({ text: 'a red flag' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.piece).toMatchObject({ id: 'custom:red_flag', title: 'Red flag', category: 'decoration', blocksMovement: false, build: { instant: true }, createdAtMs: 5_000 });
    expect(result.piece.provenance).toEqual({ kind: 'generated', artist: 'model', model: 'claude-opus-5-5', request: 'a red flag' });
    expect(result.piece.art.rows).toEqual(flagRows);
    expect([result.repairs, result.retried, result.calls]).toEqual([[], false, 1]);
    expect(result.usage).toEqual(usage);
    // 800 x $4 + 3000 x $20 + 7000 x $0.20 per million.
    expect(result.costUsd).toBeCloseTo(0.0032 + 0.06 + 0.0014, 6);
  });

  it('repairs short and long rows, missing rows, blank characters, unknown characters and extra colours, and says so', async () => {
    const rows = flagRows.map((r) => r.replace(/\.+$/, '')); // trailing transparency dropped: short rows
    rows[30] = `${flagRows[30] ?? ''}....`; // one row too long, only by transparency
    rows[40] = (flagRows[40] ?? '').replace('.', ' ').replace('.', 'x');
    rows[50] = (flagRows[50] ?? '').replace('.', '7');
    const body = { ...good, rows: rows.slice(3), extraColours: [{ char: '7', hex: '#ff0000' }] };
    const result = await artist(new ScriptedModel([ok(body)])).draw({ text: 'a red flag' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const codes = result.repairs.map((r) => r.code);
    expect(codes).toEqual(expect.arrayContaining(['row_count', 'row_length', 'unknown_chars', 'extra_colours']));
    const text = result.repairs.map((r) => r.message).join(' ');
    expect(text).toContain('3 transparent rows were added at the top');
    expect(text).toContain('"x" (1)');
    expect(text).toContain('mapped to the nearest palette colour');
    const grid = gridOf(result.piece);
    expect(grid.height).toBe(64);
    // The picture did not move: the pole's foot is where it was.
    expect(grid.at(15, 58)).toBe(exampleOnCanvas(WORKED_EXAMPLES[0] as (typeof WORKED_EXAMPLES)[number]).at(15, 58));
    // #ff0000 became the nearest warm palette colour (in Oklab, the bright orange-red 42).
    expect([20, 21, 41, 28, 42]).toContain(grid.at(flagRows[50]?.indexOf('.') ?? 0, 50));
  });

  it('adds the outline when the model forgot it, reads JSON wrapped in prose, and shortens an overlong title', async () => {
    const plain = Array.from({ length: 64 }, (_, y) => (y >= 30 && y <= 61 ? `${'.'.repeat(8)}${'P'.repeat(8)}${'L'.repeat(8)}${'.'.repeat(8)}` : '.'.repeat(32)));
    const body = { ...good, title: 'A really very long title for a little crate of stuff', rows: plain };
    const result = await artist(new ScriptedModel([ok(`Here you go:\n\`\`\`json\n${JSON.stringify(body)}\n\`\`\``)])).draw({ text: 'a crate' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.repairs.map((r) => r.code)).toEqual(expect.arrayContaining(['wrapped_json', 'outline', 'title']));
    expect(gridOf(result.piece).at(7, 40)).toBe(1);
    expect(result.piece.title.length).toBeLessThanOrEqual(40);
  });

  it('retries once, in the same conversation, telling the model exactly what was wrong', async () => {
    const empty = { ...good, rows: Array.from({ length: 64 }, () => '.'.repeat(32)) };
    const model = new ScriptedModel([ok(empty), ok(good)]);
    const result = await artist(model).draw({ text: 'a red flag' });
    expect(result).toMatchObject({ ok: true, retried: true, calls: 2 });
    const second = model.sent[1];
    expect(second?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(second?.messages[1]?.content).toBe(JSON.stringify(empty));
    expect(second?.messages[2]?.content).toContain('Nothing is drawn');
    expect(second?.messages[2]?.content).toContain('same 32 by 64 canvas');
    expect(result.ok && result.usage.outputTokens).toBe(6_000);
  });

  it('keeps the better of two flawed drawings, and reports what is still wrong', async () => {
    // First a flag floating 20 rows above the ground (one problem), then a solid block (several).
    const up = [...flagRows.slice(20), ...Array.from({ length: 20 }, () => '.'.repeat(32))];
    const model = new ScriptedModel([ok({ ...good, rows: up }), ok({ ...good, rows: Array.from({ length: 64 }, () => 'P'.repeat(32)) })]);
    const result = await artist(model).draw({ text: 'a red flag' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.calls).toBe(2);
    expect(result.issues.map((i) => i.code)).toContain('no_ground_contact');
    expect(result.issues.map((i) => i.code)).not.toContain('solid_block');
    expect(gridOf(result.piece).at(16, 60)).toBe(0);
  });

  it('returns refusals, truncation and transport failures as results, with usage', async () => {
    const refusal = await artist(new ScriptedModel([{ ok: false, kind: 'refusal', message: 'Claude declined to draw this (cyber).', usage }])).draw({ text: 'a flag' });
    expect(refusal).toMatchObject({ ok: false, kind: 'refusal', calls: 1, usage });
    const cut = await artist(new ScriptedModel([{ ok: false, kind: 'max_tokens', message: 'cut off', usage: NO_USAGE }])).draw({ text: 'a flag' });
    expect(cut).toMatchObject({ ok: false, kind: 'max_tokens' });
    // A transport failure on the retry keeps the usable first drawing.
    const empty = { ...good, rows: Array.from({ length: 64 }, (_, y) => (y < 4 ? 'P'.repeat(32) : '.'.repeat(32))) };
    const kept = await artist(new ScriptedModel([ok(empty), { ok: false, kind: 'network', message: 'offline', usage: NO_USAGE }])).draw({ text: 'a flag' });
    expect(kept).toMatchObject({ ok: true, calls: 2 });
  });

  it('gives up on garbage after the retry, saying why', async () => {
    const model = new ScriptedModel([ok('not json at all'), ok({ rows: 'nope' })]);
    const result = await artist(model).draw({ text: 'a flag' });
    expect(result).toMatchObject({ ok: false, kind: 'invalid_reply', calls: 2 });
    expect(result.ok ? '' : result.message).toContain('could not be read as a picture twice');
    expect(model.sent[1]?.messages[2]?.content).toContain('the reply is not JSON');
    const blank = { ...good, rows: Array.from({ length: 64 }, () => '.'.repeat(32)) };
    const nothing = await artist(new ScriptedModel([ok(blank), ok(blank)])).draw({ text: 'a flag' });
    expect(nothing).toMatchObject({ ok: false, kind: 'invalid_reply', message: expect.stringContaining('drew nothing') });
    const wild = await artist(new ScriptedModel([ok({ ...good, rows: ['A'] }), ok({ ...good, rows: Array.from({ length: 64 }, () => 'A'.repeat(500)) })])).draw({ text: 'a flag' });
    expect(wild).toMatchObject({ ok: false, kind: 'invalid_reply' });
  });

  it('refuses empty requests and footprints beyond the kit without calling the model', async () => {
    const model = new ScriptedModel([]);
    expect(await artist(model).draw({ text: '  ' })).toMatchObject({ ok: false, kind: 'bad_request', calls: 0 });
    expect(await artist(model).draw({ text: 'a flag', footprint: { w: 6, h: 6 } })).toMatchObject({ ok: false, kind: 'bad_request' });
    expect(model.sent).toHaveLength(0);
  });

  it('estimates prompt and reply sizes per canvas from the real prompt', () => {
    const a = artist(new ScriptedModel([]));
    const small = a.estimate({ w: 1, h: 1 }, 'standard');
    const big = a.estimate({ w: 4, h: 4 }, 'tall');
    expect(small.canvas).toEqual({ width: 32, height: 64 });
    expect(small.systemChars).toBe(buildArtSystem().length);
    expect(big.replyChars).toBe(224 * 131 + 320);
    expect(big.replyTokens).toBeGreaterThan(small.replyTokens * 10);
    expect(small.costUsd?.low).toBeGreaterThan(0);
    expect(big.costUsd?.high ?? 0).toBeGreaterThan(small.costUsd?.high ?? 0);
    expect(canvasFor({ w: 4, h: 4 }, 'tall').height).toBe(224);
  });
});
