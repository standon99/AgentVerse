// Terminal demo of the custom art kit: draws a piece from a short request and prints it in colour
// (24-bit ANSI, two characters per pixel so pixels come out roughly square), with its title,
// footprint and convention check. Run from the repo root:
//   npm run demo -w @agent-village/custom-art -- "a red flag on a stone tower"
//   npm run demo -w @agent-village/custom-art -- --help
import { LOCAL_PRESETS, type ThinkingOff } from '@agent-village/director';
import {
  AnthropicTextModel,
  ARCHETYPES,
  CANVAS_SIZES,
  DEFAULT_ART_MODEL,
  ModelArtist,
  OpenAiCompatibleTextModel,
  ProceduralArtist,
  checkConventions,
  colourOf,
  footprintLabel,
  gridOf,
  type CanvasSize,
  type CustomPiece,
  type Effort,
  type Footprint,
  type PixelGrid,
  type TextModel,
} from '../src/index.js';

const HELP = `Custom art demo: draws a piece for the village from a short request and prints it in colour.

Usage: npm run demo -w @agent-village/custom-art -- ["request"] [flags]

  "request"             What to draw (default: "a red flag on a stone tower"). The built-in artist
                        knows: ${ARCHETYPES.map((a) => a.keywords[0] ?? a.id).join(', ')}
                        (and colours, materials and size words such as "small" or "3x3").
  --seed N              Seed for the built-in artist (default 1). Same request and seed, same piece.
  --variations N        Draw N seeds side by side (default 1, at most 8).
  --footprint WxH       Footprint in tiles, e.g. 2x2 (default: from the request).
  --size S              Canvas: ${CANVAS_SIZES.join(' | ')} (default: from the request).
  --rows                Also print the rows in the one-character palette encoding.

Model (default: the built-in procedural artist; no key, no network, no cost):
  --cloud               Draw with Claude (default model ${DEFAULT_ART_MODEL}). Reads the API key only from the
                        ANTHROPIC_API_KEY environment variable, which you set in your own shell first.
                        This spends real tokens (roughly 5 to 50 US cents a piece; the cost is printed).
  --effort E            low | medium | high (default medium) for --cloud.
  --base-url URL        Draw with a local OpenAI-compatible server instead, e.g. ${LOCAL_PRESETS.ollama.baseUrl} (Ollama),
                        ${LOCAL_PRESETS.llamaCpp.baseUrl} (llama.cpp) or ${LOCAL_PRESETS.lmStudio.baseUrl} (LM Studio).
  --model NAME          Model on that server (default qwen3.5:9b), or the Claude model id with --cloud.
  --thinking-off MODE   reasoning_effort | chat_template_kwargs | no_think_tag | none (default none) for --base-url.
`;

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const out = (line = ''): void => {
  process.stdout.write(`${line}\n`);
};

if (args.includes('--help') || args.includes('-h')) {
  out(HELP);
  process.exit(0);
}

const valued = new Set(['--seed', '--variations', '--footprint', '--size', '--effort', '--base-url', '--model', '--thinking-off']);
const text = args.find((a, i) => !a.startsWith('--') && !valued.has(args[i - 1] ?? '')) ?? 'a red flag on a stone tower';
const seed = Number(flag('--seed') ?? 1);
const variations = Math.max(1, Math.min(8, Number(flag('--variations') ?? 1)));
const fp = flag('--footprint');
const footprint: Footprint | undefined = fp !== undefined && /^\d+x\d+$/.test(fp) ? { w: Number(fp.split('x')[0]), h: Number(fp.split('x')[1]) } : undefined;
const sizeArg = flag('--size');
const size = sizeArg !== undefined && (CANVAS_SIZES as readonly string[]).includes(sizeArg) ? (sizeArg as CanvasSize) : undefined;
const clock = { now: (): number => Date.now() };

// ---- Drawing in the terminal --------------------------------------------------------------------

const colour = process.stdout.isTTY !== false && process.env['NO_COLOR'] === undefined;

/** Rows of text for a grid: two characters per pixel, transparent as a faint checkerboard so the silhouette shows. */
function render(grid: PixelGrid): string[] {
  const lines: string[] = [];
  const bounds = grid.bounds();
  const top = Math.max(0, (bounds?.y0 ?? 0) - 1);
  for (let y = top; y < grid.height; y++) {
    let line = '';
    for (let x = 0; x < grid.width; x++) {
      const c = colourOf(grid.at(x, y));
      if (!colour) line += c === undefined ? '  ' : '##';
      else if (c === undefined) line += (x + y) % 2 === 0 ? '\x1b[48;2;58;62;52m  ' : '\x1b[48;2;52;56;47m  ';
      else line += `\x1b[48;2;${c.r};${c.g};${c.b}m  `;
    }
    lines.push(colour ? `${line}\x1b[0m` : line);
  }
  return lines;
}

/** Several renders side by side, bottoms aligned (the ground line is shared). */
function sideBySide(grids: readonly PixelGrid[]): string[] {
  const blocks = grids.map(render);
  const height = Math.max(...blocks.map((b) => b.length));
  const lines: string[] = [];
  for (let i = 0; i < height; i++) {
    lines.push(
      blocks
        .map((b, k) => {
          const row = b[i - (height - b.length)];
          return row ?? ' '.repeat((grids[k]?.width ?? 0) * 2);
        })
        .join('   '),
    );
  }
  return lines;
}

function describe(piece: CustomPiece): void {
  out(`${piece.title}  (${piece.id})`);
  out(`  ${piece.description}`);
  out(`  footprint ${footprintLabel(piece.footprint)}, ${piece.art.size} canvas ${piece.art.width}x${piece.art.height}, anchor (${piece.art.anchor.x}, ${piece.art.anchor.y}), ${piece.category}, ${piece.blocksMovement ? 'blocks walking' : 'walkable'}, ${piece.build.instant ? 'appears at once' : `villagers build it (${Object.entries(piece.build.cost).map(([k, v]) => `${v} ${k}`).join(', ')}, ${piece.build.workSeconds} s of work)`}`);
  const issues = checkConventions(gridOf(piece), { footprint: piece.footprint, size: piece.art.size });
  out(`  conventions: ${issues.length === 0 ? 'all followed' : issues.map((i) => `[${i.severity}] ${i.message}`).join(' ')}`);
}

// ---- Model or procedural ------------------------------------------------------------------------

function chooseModel(): TextModel | undefined {
  if (args.includes('--cloud')) {
    const model = flag('--model');
    const effort = flag('--effort') as Effort | undefined;
    return new AnthropicTextModel({ getApiKey: () => process.env['ANTHROPIC_API_KEY'], ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) });
  }
  const baseUrl = flag('--base-url');
  if (baseUrl !== undefined) {
    return new OpenAiCompatibleTextModel({ baseUrl, model: flag('--model') ?? 'qwen3.5:9b', thinkingOff: (flag('--thinking-off') as ThinkingOff | undefined) ?? 'none' });
  }
  return undefined;
}

const model = chooseModel();
if (model === undefined) {
  const artist = new ProceduralArtist({ clock });
  const pieces: CustomPiece[] = [];
  for (let k = 0; k < variations; k++) {
    const r = artist.draw({ text, seed: seed + k, ...(footprint !== undefined ? { footprint } : {}), ...(size !== undefined ? { size } : {}) });
    if (!r.ok) {
      out(r.message);
      process.exit(1);
    }
    pieces.push(r.piece);
    if (k === 0) {
      out(`Built-in artist: "${text}" -> ${r.archetype}${r.note !== undefined ? ` (${r.note})` : ''}`);
      out();
    }
  }
  for (const line of sideBySide(pieces.map(gridOf))) out(line);
  out();
  pieces.forEach((p, k) => {
    if (variations > 1) out(`seed ${seed + k}:`);
    describe(p);
  });
  if (args.includes('--rows')) for (const row of pieces[0]?.art.rows ?? []) out(row);
} else {
  const artist = new ModelArtist({ model, clock });
  out(`Drawing "${text}" with ${model.label}...`);
  const result = await artist.draw({ text, ...(footprint !== undefined ? { footprint } : {}), ...(size !== undefined ? { size } : {}) });
  const spent = `${result.calls} call${result.calls === 1 ? '' : 's'}, ${result.usage.inputTokens} input + ${result.usage.cacheReadTokens} cached + ${result.usage.cacheWriteTokens} cache-write + ${result.usage.outputTokens} output tokens${result.costUsd !== null ? `, about $${result.costUsd.toFixed(3)}` : ''}`;
  if (!result.ok) {
    out(`Could not draw it (${result.kind}): ${result.message}`);
    out(`Spent: ${spent}`);
    process.exit(1);
  }
  out();
  for (const line of render(gridOf(result.piece))) out(line);
  out();
  describe(result.piece);
  if (result.repairs.length > 0) out(`  repaired: ${result.repairs.map((r) => r.message).join(' ')}`);
  out(`  ${result.retried ? 'needed a second attempt; ' : ''}spent: ${spent}`);
  if (args.includes('--rows')) for (const row of result.piece.art.rows) out(row);
}
