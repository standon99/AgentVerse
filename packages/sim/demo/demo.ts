// Terminal demo of the village simulation: generate, live a while, dam the stream, show the reroute.
// Run from the repo root: npm run demo -w @agent-village/sim -- [seed]
import { AsciiMap, World, type IntentTarget, type SimEvent, type VillagerView } from '../src/index.js';

// The package has no Node types on purpose (it must run in a browser); declare the two bits used here.
declare const process: { readonly argv: readonly string[]; readonly stdout: { write(text: string): boolean } };

const out = (line = ''): void => {
  process.stdout.write(`${line}\n`);
};

const seed = process.argv[2] ?? '3';
const TICK_MS = 100;
const ascii = new AsciiMap();

const world = World.generate({ seed, villagerCount: 12 });
const events: SimEvent[] = [];
world.on((e) => events.push(e));

const positions = (): { x: number; y: number }[] => world.villagers().map((v) => ({ x: v.x, y: v.y }));
const run = (ms: number): void => {
  for (let t = 0; t < ms; t += TICK_MS) world.step(TICK_MS);
};
const section = (title: string): void => {
  out();
  out(`=== ${title} ${'='.repeat(Math.max(0, 70 - title.length))}`);
};

section(`World from seed "${seed}" (theme: ${world.theme.name})`);
out(ascii.render(world.map, { villagers: positions() }).map((r, y) => `${String(y).padStart(2)} ${r}`).join('\n'));
out();
out(ascii.legend());
out(`Landmarks: ${world.landmarks().map((l) => l.id).join(', ')}`);

section('Scripted life (no LLM): a frame every 3 simulated minutes');
for (let frame = 1; frame <= 3; frame++) {
  events.length = 0;
  run(3 * 60_000);
  const finished = events.filter((e): e is Extract<SimEvent, { type: 'actionFinished' }> => e.type === 'actionFinished');
  const byAction = new Map<string, number>();
  for (const e of finished) byAction.set(e.actionId, (byAction.get(e.actionId) ?? 0) + 1);
  const forest = world.forest();
  out();
  out(`-- ${world.clock.describe()} | trees ${forest.trees} (target ${forest.target}) | done: ${[...byAction].map(([a, n]) => `${a} x${n}`).join(', ')}`);
  out(ascii.render(world.map, { villagers: positions() }).map((r, y) => `${String(y).padStart(2)} ${r}`).join('\n'));
}

section('Damming the stream');
const site = bestDamSite();
if (site === null) {
  out('This map has no stream a single dam can reroute. Try another seed.');
} else {
  const builder = nearestFreeVillager(site);
  out(`Best dam site: ${site.x},${site.y} (dries ${site.dried} tiles, wets ${site.wetted}). Builder: ${builder.name}.`);
  gatherFor(builder, { wood: 2, stone: 1 });
  const before = ascii.render(world.map);
  const waterBefore = Uint8Array.from({ length: world.map.width * world.map.height }, (_, i) => world.map.waterAt(i % world.map.width, Math.floor(i / world.map.width)));
  const result = world.submitIntent({ villagerId: builder.id, actionId: 'build_dam', target: { type: 'tile', x: site.x, y: site.y }, source: 'user' });
  out(result.accepted ? `Intent accepted: ${result.summary}` : `Intent rejected: ${result.reason}`);
  if (result.accepted) {
    waitFor(builder.id, 'build_dam');
    const after = ascii.render(world.map);
    out();
    out(`${' '.repeat(3)}BEFORE${' '.repeat(world.map.width - 3)}AFTER (# is the dam)`);
    out(ascii.sideBySide(before, after).join('\n'));
    const marks = new Map<number, string>();
    for (let i = 0; i < waterBefore.length; i++) {
      const was = waterBefore[i] as number;
      const now = world.map.waterAt(i % world.map.width, Math.floor(i / world.map.width));
      if (was > 0 && now === 0) marks.set(i, 'x');
      else if (was === 0 && now > 0) marks.set(i, '+');
    }
    out();
    out('Change: x = old bed now dry, + = newly under water');
    out(ascii.render(world.map, { marks }).map((r, y) => `${String(y).padStart(2)} ${r}`).join('\n'));
  }
}

section('Action catalogue (what the orchestrator may choose from)');
const description = world.describeActions();
for (const a of description.actions) {
  const costs = a.costs === undefined ? '' : ` costs ${Object.entries(a.costs).map(([k, n]) => `${n} ${k}`).join(', ')};`;
  out(`${a.id.padEnd(14)} ${String(a.seconds).padStart(3)}s  target: ${a.target};${costs} yields ${a.yields}`);
}
out();
out(`Intent schema: ${JSON.stringify(description.intentSchema).length} characters of JSON.`);

section('Digest (what the orchestrator reads each call)');
const digest = world.digest();
out(digest);
out();
out(`Digest size: ${digest.length} characters, roughly ${Math.round(digest.length / 3.6)} tokens.`);

// ---- helpers --------------------------------------------------------------------------------

/**
 * The stream tile where one dam reroutes the most: it dries the most old bed and opens the longest
 * new running course (a pool alone does not count), preferring new courses far from the old one.
 */
function bestDamSite(): { x: number; y: number; dried: number; wetted: number } | null {
  const map = world.map;
  const standing = world.water?.standing;
  let best: { x: number; y: number; dried: number; wetted: number; score: number } | null = null;
  for (let y = 1; y < map.height - 1; y++) {
    for (let x = 1; x < map.width - 1; x++) {
      if (map.waterAt(x, y) !== 1 || standing?.[y * map.width + x] === 1 || map.featureAt(x, y) !== undefined) continue;
      const preview = world.previewWater([{ x, y, kind: 'dam' }]);
      let dried = 0;
      let wetted = 0;
      let newCourse = 0;
      for (let i = 0; i < preview.depth.length; i++) {
        const was = map.waterAt(i % map.width, Math.floor(i / map.width));
        if (was > 0 && preview.depth[i] === 0) dried++;
        if (was === 0 && (preview.depth[i] as number) > 0) {
          wetted++;
          if (preview.standing[i] === 0) newCourse++;
        }
      }
      if (dried < 3 || wetted < 3) continue;
      // Prefer dams that send the water far from its old bed, not one row over.
      let far = 0;
      for (let i = 0; i < preview.depth.length; i++) {
        if (preview.depth[i] === 0 || map.waterAt(i % map.width, Math.floor(i / map.width)) > 0) continue;
        far = Math.max(far, distanceToOldWater(i % map.width, Math.floor(i / map.width)));
      }
      const score = Math.min(dried, newCourse) * 10 + far;
      if (best === null || score > best.score) best = { x, y, dried, wetted, score };
    }
  }
  return best;
}

function distanceToOldWater(x: number, y: number): number {
  const map = world.map;
  for (let r = 1; r < 12; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) === r && map.inBounds(x + dx, y + dy) && map.waterAt(x + dx, y + dy) > 0) return r;
      }
    }
  }
  return 12;
}

function nearestFreeVillager(p: { x: number; y: number }): VillagerView {
  const all = world.villagers().filter((v) => v.busy === null);
  all.sort((a, b) => Math.max(Math.abs(a.x - p.x), Math.abs(a.y - p.y)) - Math.max(Math.abs(b.x - p.x), Math.abs(b.y - p.y)));
  const v = all[0];
  if (v === undefined) throw new Error('No villagers.');
  return v;
}

/** Sends the villager (as the user) to chop and quarry until it carries what the dam costs. */
function gatherFor(v: VillagerView, need: Record<string, number>): void {
  const plan: [string, string][] = [
    ['wood', 'chop_tree'],
    ['stone', 'gather_stone'],
  ];
  for (let attempt = 0; attempt < 8; attempt++) {
    const missing = plan.find(([item]) => (world.villager(v.id)?.inventory[item] ?? 0) < (need[item] ?? 0));
    if (missing === undefined) return;
    const target: IntentTarget = { type: 'none' };
    const r = world.submitIntent({ villagerId: v.id, actionId: missing[1], target, source: 'user' });
    out(r.accepted ? `  ${r.summary}` : `  (${missing[1]} refused: ${r.reason})`);
    if (r.accepted) waitFor(v.id, missing[1]);
  }
}

function waitFor(villagerId: string, actionId: string): void {
  for (let t = 0; t < 10 * 60_000; t += TICK_MS) {
    world.step(TICK_MS);
    const done = events.find(
      (e): e is Extract<SimEvent, { type: 'actionFinished' | 'taskEnded' }> =>
        (e.type === 'actionFinished' || e.type === 'taskEnded') && e.villagerId === villagerId && e.actionId === actionId && e.timeMs >= world.timeMs - TICK_MS,
    );
    if (done !== undefined) {
      out(`  ${done.type === 'actionFinished' ? done.summary : `${actionId} ended: ${done.reason}`}`);
      return;
    }
  }
  out(`  (gave up waiting for ${actionId})`);
}
