// Terminal demo of the director: give the village instructions and watch them carried out. By
// default it asks for a farming village and a wall around the town: the director only places
// things; scripted life fetches materials, builds, sows and harvests; the weather changes midway.
// Run from the repo root:
//   npm run demo -w @agentverse/director -- "dam the stream and replant the forest"
//   npm run demo -w @agentverse/director -- --help
import { AsciiMap, World, type MapView } from '@agentverse/sim';
import {
  AnthropicDirectorModel,
  Director,
  LOCAL_PRESETS,
  ManualTime,
  OpenAiCompatibleDirectorModel,
  ScriptedDirectorModel,
  describePlacement,
  estimateTokens,
  type DirectorEvent,
  type DirectorModel,
  type ThinkingOff,
} from '../src/index.js';

const HELP = `Director demo: generates a village, gives the director your instruction, steps the world and
prints the map before and after, every plan and its outcomes, and the usage meter.

Usage: npm run demo -w @agentverse/director -- ["instruction"] [flags]

  "instruction"         What to ask (default: "build a farming village by the stream", then
                        "build a wall around the town"). Try also "dam the stream and replant the forest".
  --no-weather          Keep the sky as it comes (by default it rains at minute 8 and storms at minute 20).
  --theme "text"        Overarching theme, e.g. "a quiet medieval village".
  --seed N              World seed (default 3).
  --villagers N         Villagers (default 12).
  --minutes N           Simulated minutes to run (default 30).

Model (default: the scripted keyword planner; no key, no network):
  --base-url URL        Use a local OpenAI-compatible server, e.g. ${LOCAL_PRESETS.ollama.baseUrl} (Ollama),
                        ${LOCAL_PRESETS.llamaCpp.baseUrl} (llama.cpp) or ${LOCAL_PRESETS.lmStudio.baseUrl} (LM Studio).
  --model NAME          Model name on that server (default qwen3.5:4b), or the Claude model id with --cloud.
  --thinking-off MODE   reasoning_effort (Ollama, default) | chat_template_kwargs (llama.cpp) | no_think_tag | none.
  --cloud               Use Claude (default model claude-haiku-5-5). Reads the API key from the
                        ANTHROPIC_API_KEY environment variable, which you set in your own shell first.
                        This spends real tokens; the usage meter at the end shows how many.
`;

declare const process: {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: { write(text: string): boolean };
};

const out = (line = ''): void => {
  process.stdout.write(`${line}\n`);
};

// ---- Arguments ------------------------------------------------------------------------------

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
if (args.includes('--help') || args.includes('-h')) {
  out(HELP);
} else {
  await main();
}

async function main(): Promise<void> {
  const valueFlags = new Set(['--theme', '--seed', '--villagers', '--minutes', '--base-url', '--model', '--thinking-off']);
  const positional = args.filter((a, i) => !a.startsWith('--') && !valueFlags.has(args[i - 1] ?? ''));
  const given = positional.join(' ').trim();
  const instructions = given === '' ? ['build a farming village by the stream', 'build a wall around the town'] : [given];
  const theme = flag('--theme') ?? '';
  const seed = flag('--seed') ?? '3';
  const villagerCount = Number(flag('--villagers') ?? 12);
  const minutes = Number(flag('--minutes') ?? 30);
  const weather = !args.includes('--no-weather');

  const model = chooseModel();
  const world = World.generate({ seed, villagerCount });
  const time = new ManualTime(Date.UTC(2026, 11, 5, 9));
  const director = new Director({ world, model, clock: time, scheduler: time, settings: { cadenceMs: 60_000, followUpGapMs: 5_000 } });
  const ascii = new AsciiMap();
  const start = time.now();
  const stamp = (at: number): string => {
    const s = Math.round((at - start) / 1000);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  let promptSizes: { system: number; context: number } | null = null;
  director.on((e) => report(e, stamp, (sizes) => (promptSizes ??= sizes)));

  section(`Village from seed "${seed}" with ${villagerCount} villagers; model: ${model.label}`);
  const before = ascii.render(world.map, { villagers: world.villagers().map((v) => ({ x: v.x, y: v.y })) });
  const waterBefore = waterOf(world.map);
  const featuresBefore = featureCounts(world);
  out(numbered(before));
  out(`Landmarks: ${world.landmarks().map((l) => l.id).join(', ')}`);

  section('Director at work');
  if (theme !== '') director.setTheme(theme);
  for (const instruction of instructions) {
    out(`[00:00] You: "${instruction}"${theme === '' ? '' : ` (theme: ${theme})`}`);
    director.instruct(instruction);
  }
  const harvests = { n: 0 };
  world.on((e) => {
    if (e.type === 'actionFinished' && e.actionId === 'harvest') harvests.n++;
    if (e.type === 'weatherChanged') out(`[${stamp(time.now())}] Weather: ${e.from} -> ${e.to}`);
    if (e.type === 'siteCompleted' && e.placementDone) out(`[${stamp(time.now())}] Built: ${e.partOf.replace(/_/g, ' ')} at ${e.at.x},${e.at.y}`);
  });
  director.play();

  // One clock drives both: the world steps 100 ms of simulated time per 100 ms of director time.
  const TICK = 100;
  // Runs the whole time even once instructions are done, so crops ripen and get harvested.
  for (let t = 0; t < minutes * 60_000; t += TICK) {
    world.step(TICK);
    time.advance(TICK);
    await director.settle();
    if (weather && t === 8 * 60_000) world.setWeather('rain', 6 * 60_000);
    if (weather && t === 20 * 60_000) world.setWeather('storm', 2 * 60_000);
    if (weather && t === 20 * 60_000 + 1000) {
      out(`[${stamp(time.now())}] ${world.villagers().filter((v) => v.task?.actionId === 'shelter').length} of ${world.villagers().length} villagers take shelter; outdoor work pauses.`);
    }
    if (t > 0 && t % (10 * 60_000) === 0) {
      out(`[${stamp(time.now())}] ${world.clock.describe()}, ${world.weather.kind}; open sites ${world.sites().length}; harvests so far ${harvests.n}`);
      out(numbered(ascii.render(world.map, { villagers: world.villagers().map((v) => ({ x: v.x, y: v.y })) })));
    }
  }
  director.pause();
  if (director.instructions().length > 0) out(`[${stamp(time.now())}] Stopped after ${minutes} simulated minutes with an instruction still standing.`);
  out(`[${stamp(time.now())}] Harvests by scripted life: ${harvests.n}.`);

  section('Before and after');
  const after = ascii.render(world.map, { villagers: world.villagers().map((v) => ({ x: v.x, y: v.y })) });
  out(`${' '.repeat(3)}BEFORE${' '.repeat(world.map.width - 3)}AFTER`);
  out(ascii.sideBySide(before, after).join('\n'));
  const marks = new Map<number, string>();
  waterOf(world.map).forEach((now, i) => {
    const was = waterBefore[i] ?? 0;
    if (was > 0 && now === 0) marks.set(i, 'x');
    else if (was === 0 && now > 0) marks.set(i, '+');
  });
  if (marks.size > 0) {
    out();
    out('Water change: x = old bed now dry, + = newly under water');
    out(numbered(ascii.render(world.map, { marks })));
  }
  const featuresAfter = featureCounts(world);
  const changed = [...new Set([...featuresBefore.keys(), ...featuresAfter.keys()])]
    .map((k) => [k, (featuresAfter.get(k) ?? 0) - (featuresBefore.get(k) ?? 0)] as const)
    .filter(([, d]) => d !== 0)
    .map(([k, d]) => `${k} ${d > 0 ? '+' : ''}${d}`);
  out();
  out(`Features changed (director and scripted life together): ${changed.join(', ') || 'none'}`);

  section('Usage');
  const u = director.usage();
  out(`Calls ${u.calls}; tokens in ${u.usage.inputTokens}, out ${u.usage.outputTokens}, cache read ${u.usage.cacheReadTokens}, cache write ${u.usage.cacheWriteTokens}.`);
  out(`Estimated cost: ${u.estimatedCostUsd === null ? 'unknown (no price for this model)' : `$${u.estimatedCostUsd.toFixed(5)}`} (prices checked ${u.pricesChecked}).`);
  const sizes = promptSizes as { system: number; context: number } | null;
  if (sizes !== null) {
    out(`First prompt: system ${sizes.system} chars (~${estimateTokens('x'.repeat(sizes.system))} tokens, cacheable), context ${sizes.context} chars (~${estimateTokens('x'.repeat(sizes.context))} tokens).`);
  }
  director.dispose();
}

function chooseModel(): DirectorModel {
  if (args.includes('--cloud')) {
    const model = flag('--model');
    return new AnthropicDirectorModel({ getApiKey: () => process.env['ANTHROPIC_API_KEY'], ...(model === undefined ? {} : { model }) });
  }
  const baseUrl = flag('--base-url');
  if (baseUrl !== undefined) {
    const thinkingOff = (flag('--thinking-off') ?? 'reasoning_effort') as ThinkingOff;
    return new OpenAiCompatibleDirectorModel({ baseUrl, model: flag('--model') ?? 'qwen3.5:4b', thinkingOff });
  }
  return new ScriptedDirectorModel();
}

function report(e: DirectorEvent, stamp: (at: number) => string, onSizes: (s: { system: number; context: number }) => void): void {
  const t = `[${stamp(e.at)}]`;
  switch (e.type) {
    case 'planRequested':
      onSizes(e.promptChars);
      out(`${t} Plan requested (${e.trigger}) from ${e.model}.`);
      return;
    case 'skipped':
      if (e.reason === 'plan_in_progress') out(`${t} ${e.message}`);
      return;
    case 'planApplied':
      out(`${t} Director: ${e.note || '(no note)'}`);
      for (const o of e.outcomes) {
        const target = o.intent.target === undefined ? '' : ` ${JSON.stringify(o.intent.target)}`;
        out(`        ${o.status === 'accepted' ? 'OK ' : 'NO '} ${o.intent.villager} ${o.intent.action}${target}: ${o.message}`);
      }
      for (const p of e.placements) out(`        ${p.status === 'accepted' ? 'OK ' : 'NO '} ${describePlacement(p.placement)}: ${p.message}`);
      return;
    case 'instructionCompleted':
      out(`${t} Instruction ${e.instruction.id} complete: "${e.instruction.text}" (${Object.entries(e.instruction.progress).map(([a, n]) => `${a} x${n}`).join(', ')})`);
      return;
    case 'error':
      out(`${t} ERROR (${e.kind}): ${e.message}`);
      return;
    case 'limitReached':
      out(`${t} LIMIT: ${e.message}`);
      return;
    default:
      return;
  }
}

function section(title: string): void {
  out();
  out(`=== ${title} ${'='.repeat(Math.max(0, 70 - title.length))}`);
}

function numbered(rows: readonly string[]): string {
  return rows.map((r, y) => `${String(y).padStart(2)} ${r}`).join('\n');
}

function waterOf(map: MapView): number[] {
  return Array.from({ length: map.width * map.height }, (_, i) => map.waterAt(i % map.width, Math.floor(i / map.width)));
}

function featureCounts(world: World): Map<string, number> {
  const counts = new Map<string, number>();
  for (const f of world.features()) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1);
  return counts;
}
