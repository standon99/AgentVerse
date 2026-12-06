// Terminal demo of the village simulation: generate, build a town by placing things (scripted life
// does the work), watch the weather change, dam the stream and show the reroute.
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

section('A town gets built: placements only; scripted life fetches materials and builds');
// What a user or the director would ask: what, and roughly where. The world works out the tiles.
const home = world.villagers()[0]?.id ?? '';
const stream = world.landmarks().find((l) => l.kind === 'stream')?.id ?? home;
const forestId = world.landmarks().find((l) => l.kind === 'forest')?.id ?? home;
const requests = [
  { placeable: 'bridge', near: stream },
  { placeable: 'farm_plot', near: home },
  { placeable: 'hut', near: home },
  { placeable: 'hut', near: home },
  { placeable: 'well', near: home },
  { placeable: 'road', from: home, to: forestId },
];
for (const r of requests) {
  const result = world.place({ ...r, source: 'director' });
  out(`place ${r.placeable} ${'near' in r ? `near ${r.near}` : `from ${r.from} to ${r.to}`}: ${result.accepted ? result.summary : `REFUSED ${result.reason}`}`);
}
const tally = (): string => {
  const finished = events.filter((e): e is Extract<SimEvent, { type: 'actionFinished' }> => e.type === 'actionFinished');
  const byAction = new Map<string, number>();
  for (const e of finished) byAction.set(e.actionId, (byAction.get(e.actionId) ?? 0) + 1);
  return ['construct', 'chop_tree', 'gather_stone', 'sow', 'harvest', 'eat'].map((a) => `${a} x${byAction.get(a) ?? 0}`).join(', ');
};
const frame = (label: string): void => {
  out();
  out(`-- ${world.clock.describe()} | weather ${world.weather.kind} | open sites ${world.sites().length} | ${label}`);
  out(ascii.render(world.map, { villagers: positions() }).map((r, y) => `${String(y).padStart(2)} ${r}`).join('\n'));
};
events.length = 0;
let wallPlaced = false;
for (let minute = 5; minute <= 30; minute += 5) {
  run(5 * 60_000);
  // Once the huts stand there is a town to wall in; the wall gets a gate so nobody is shut in.
  const town = world.landmarks().find((l) => l.kind === 'town');
  if (!wallPlaced && town !== undefined) {
    const wall = world.place({ placeable: 'wall', around: town.id, source: 'director' });
    out(`place wall around ${town.id}: ${wall.accepted ? wall.summary : `REFUSED ${wall.reason}`}`);
    wallPlaced = wall.accepted;
  }
  if (minute === 10) {
    world.setWeather('rain', 8 * 60_000);
    out('The weather turns: rain. Crops grow twice as fast; no campfires.');
  }
  if (minute % 10 === 0) frame(`since the start of building: ${tally()}`);
}
const shelter = (): number => world.villagers().filter((v) => v.task?.actionId === 'shelter').length;
world.setWeather('storm', 3 * 60_000);
run(5_000);
out();
out(`A storm breaks: ${shelter()} of ${world.villagers().length} villagers head for shelter (huts first, else trees); outdoor work pauses.`);
run(4 * 60_000);
frame(`after the storm: ${tally()}`);
const built = new Map<string, number>();
for (const f of world.features()) if (f.placedBy === 'director') built.set(f.kind, (built.get(f.kind) ?? 0) + 1);
out(`Built so far: ${[...built].map(([k, n]) => `${k} x${n}`).join(', ')}; road tiles ${countGround('road')}, tilled soil ${countGround('tilled_soil')}.`);

section('Town life: a stocked storehouse, a pen with sheep, ducks on the water, new buildings');
{
  // A storehouse, finished at once so the demo can show it being stocked.
  const store = world.place({ placeable: 'storehouse', near: home, source: 'director' });
  out(`place storehouse near ${home}: ${store.accepted ? store.summary : `REFUSED ${store.reason}`}`);
  if (store.accepted) world.completeConstructionNow(store.placementId);
  // Two villagers cut wood until their arms are full, then bring the surplus (all but 4) to the store.
  for (const v of world.villagers().slice(0, 2)) {
    gatherFor(v, { wood: 8 });
    const r = world.submitIntent({ villagerId: v.id, actionId: 'store', source: 'user' });
    out(r.accepted ? `  ${r.summary}` : `  (store refused: ${r.reason})`);
    if (r.accepted) waitFor(v.id, 'store');
  }
  for (const s of world.storehouses()) out(`Storehouse ${s.id} at ${s.at.x},${s.at.y} holds: ${Object.entries(s.stock).map(([k, n]) => `${k} ${n}`).join(', ') || 'nothing'}`);

  // A pen: a fence ringing a clear patch (the placer adds a gate), sheep inside, a dog outside.
  const patch = clearRect(6, 5);
  if (patch === null) {
    out('No clear 6 by 5 patch for a pen on this map.');
  } else {
    const pen = world.place({ placeable: 'fence', around: patch, source: 'director' });
    out(`place fence around ${patch.x0},${patch.y0}-${patch.x1},${patch.y1}: ${pen.accepted ? pen.summary : `REFUSED ${pen.reason}`}`);
    if (pen.accepted) world.completeConstructionNow(pen.placementId);
    for (const [species, dx, dy] of [['sheep', 1, 1], ['sheep', 4, 3], ['sheep', 2, 3], ['chicken', 3, 1]] as const) {
      const r = world.place({ placeable: species, at: { x: patch.x0 + dx, y: patch.y0 + dy }, source: 'director' });
      if (!r.accepted) out(`  (${species} refused: ${r.reason})`);
    }
    const dog = world.place({ placeable: 'dog', at: { x: patch.x0 - 3, y: patch.y0 }, source: 'director' });
    if (!dog.accepted) out(`  (dog refused: ${dog.reason})`);
  }
  // Ducks go where the water is.
  for (let i = 0; i < 3; i++) {
    const r = world.place({ placeable: 'duck', near: stream, source: 'director' });
    if (!r.accepted) out(`  (duck refused: ${r.reason})`);
  }
  // One or two of the new buildings, put up at once.
  for (const kind of ['tavern', 'fountain']) {
    const r = world.place({ placeable: kind, near: home, source: 'director' });
    out(`place ${kind} near ${home}: ${r.accepted ? r.summary : `REFUSED ${r.reason}`}`);
    if (r.accepted) world.completeConstructionNow(r.placementId);
  }
  const before = world.animals();
  run(3 * 60_000);
  frame('three minutes on: sheep c e = chicken sheep, d dog, u duck');
  const pigs = world.animals().filter((a) => a.species === 'sheep' || a.species === 'chicken');
  const inPen = patch === null ? 0 : pigs.filter((a) => a.x >= patch.x0 && a.x <= patch.x1 && a.y >= patch.y0 && a.y <= patch.y1).length;
  out(`${before.length} animals placed; ${inPen} of ${pigs.length} pen animals are still inside the fence. Animals: ${[...new Set(world.animals().map((a) => a.species))].map((sp) => `${sp} ${world.animals().filter((a) => a.species === sp).length}`).join(', ')}.`);
  world.setWeather('storm', 2 * 60_000);
  run(60_000);
  const home2 = world.animals().filter((a) => a.x === a.home.x && a.y === a.home.y).length;
  out(`In the storm ${home2} of ${world.animals().length} animals are on their home tiles, idle.`);
  world.setWeather('clear', 10 * 60_000);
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
    out(`${' '.repeat(3)}BEFORE${' '.repeat(world.map.width - 3)}AFTER (D is the dam)`);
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

section('Placeable catalogue (what the orchestrator may build)');
const placeables = world.describePlaceables();
for (const p of placeables.placeables) {
  const cost = p.cost === undefined ? 'free' : Object.entries(p.cost).map(([k, n]) => `${n} ${k}`).join(', ');
  out(`${p.id.padEnd(14)} ${p.category.padEnd(14)} ${p.size.padEnd(8)} [${p.where}]  ${cost}; ${p.workSeconds}s per piece`);
}
out();
out(`Placement schema: ${JSON.stringify(placeables.placementSchema).length} characters of JSON.`);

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
/** A dry, empty w by h rectangle nearest the first villager, or null. */
function clearRect(w: number, h: number): { x0: number; y0: number; x1: number; y1: number } | null {
  const map = world.map;
  const from = world.villagers()[0] ?? { x: 0, y: 0 };
  let best: { x0: number; y0: number; x1: number; y1: number; d: number } | null = null;
  // Leave a margin of one tile all round for the fence itself.
  for (let y = 2; y + h + 2 < map.height; y++) {
    for (let x = 2; x + w + 2 < map.width; x++) {
      let free = true;
      for (let dy = -1; dy <= h && free; dy++) for (let dx = -1; dx <= w && free; dx++) free = map.featureAt(x + dx, y + dy) === undefined && map.waterAt(x + dx, y + dy) === 0 && map.groundAt(x + dx, y + dy) !== 'road' && map.groundAt(x + dx, y + dy) !== 'tilled_soil';
      const d = Math.abs(x - from.x) + Math.abs(y - from.y);
      if (free && (best === null || d < best.d)) best = { x0: x, y0: y, x1: x + w - 1, y1: y + h - 1, d };
    }
  }
  return best === null ? null : { x0: best.x0, y0: best.y0, x1: best.x1, y1: best.y1 };
}

function countGround(kind: string): number {
  let n = 0;
  for (let y = 0; y < world.map.height; y++) for (let x = 0; x < world.map.width; x++) if (world.map.groundAt(x, y) === kind) n++;
  return n;
}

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
