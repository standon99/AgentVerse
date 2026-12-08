import { describe, expect, it } from 'vitest';
import { VILLAGE_CENTRE_REF, World } from '@agentverse/sim';
import { Director } from '../director.js';
import type { DirectorPlan } from '../plan.js';
import { buildPrompt } from '../prompt/prompt-builder.js';
import { ManualTime } from '../time.js';
import type { InstructionView, PlanSituation } from './director-model.js';
import { ScriptedDirectorModel } from './scripted-director-model.js';

const world = World.generate({ seed: 3, villagerCount: 6 });
const first = world.villagers()[0]?.id ?? '';

function situation(instructions: InstructionView[], landmarks = world.landmarks().map((l) => ({ id: l.id, kind: l.kind, center: l.center }))): PlanSituation {
  return {
    theme: '',
    instructions,
    villagers: world.villagers(),
    landmarks,
    lastOutcomes: [],
    lastPlacements: [],
    placeables: world.describePlaceables().placeables.map((p) => ({ id: p.id, forms: p.where })),
  };
}

async function plan(text: string, progress: Record<string, number> = {}, s: PlanSituation = situation([{ id: 'i1', text, progress }])): Promise<DirectorPlan> {
  const result = await new ScriptedDirectorModel().plan({ system: '', context: '', schema: {}, situation: s });
  if (!result.ok) throw new Error(result.message);
  return result.plan;
}

describe('the director\'s catalogue carries the new things', () => {
  const placeables = world.describePlaceables();
  const NEW = ['shop', 'tavern', 'townhouse', 'workshop', 'watchtower', 'stone_keep', 'fountain', 'statue', 'bench', 'campfire', 'signpost', 'hay_bale', 'barrel', 'crate', 'sacks', 'woodpile', 'flower_planter', 'scarecrow', 'cart', 'wagon', 'rowboat', 'quarry', 'mine', 'chicken', 'sheep', 'cow', 'dog', 'cat', 'duck', 'rabbit', 'fox'];

  it('lists every one, with the animals category, in the text and the schema sent to the model', () => {
    const ids = placeables.placeables.map((p) => p.id);
    for (const id of NEW) expect(ids, id).toContain(id);
    expect(placeables.placeables.filter((p) => p.category === 'animals')).toHaveLength(8);
    const prompt = buildPrompt({ description: world.describeActions(), placeables, lastPlacements: [], theme: '', instructions: [], lastOutcomes: [], since: [], digest: world.digest() });
    for (const p of placeables.placeables) expect(prompt.system).toContain(`- ${p.id} ${p.size} [${p.where}]`);
    expect(prompt.system).toContain('- chicken 1x1 [near | at]; appears at once');
    expect(prompt.system).toContain('- hay_bale 1x1 [near | at]; appears at once');
    expect(prompt.system).toContain('- quarry 2x2');
    const schema = JSON.stringify(placeables.placementSchema);
    for (const id of NEW) expect(schema, id).toContain(`"${id}"`);
  });

  it('lists the pastimes among the actions, and keeps store and construct out', () => {
    const actions = world.describeActions().actions.map((a) => a.id);
    for (const id of ['read', 'sit_bench', 'watch_water', 'draw_water', 'browse_market', 'tend_animals', 'admire']) expect(actions, id).toContain(id);
    expect(actions).not.toContain('store');
    expect(actions).not.toContain('construct');
  });
});

describe('the scripted planner reads the new words', () => {
  it.each([
    ['build a tavern', 'tavern'],
    ['add a fountain', 'fountain'],
    ['put up a shop', 'shop'],
    ['build a townhouse', 'townhouse'],
    ['build a workshop', 'workshop'],
    ['build a stone keep', 'stone_keep'],
    ['add a statue', 'statue'],
    ['put a bench here', 'bench'],
    ['build a campfire', 'campfire'],
    ['add a signpost', 'signpost'],
    ['put a hay bale out', 'hay_bale'],
    ['put out a barrel', 'barrel'],
    ['add a crate', 'crate'],
    ['put out grain sacks', 'sacks'],
    ['add a woodpile', 'woodpile'],
    ['place a flower planter', 'flower_planter'],
    ['put up a scarecrow', 'scarecrow'],
    ['build a cart', 'cart'],
    ['add a wagon', 'wagon'],
    ['put a rowboat on the water', 'rowboat'],
    ['build a quarry', 'quarry'],
  ])('"%s" places one %s', async (text, kind) => {
    const p = await plan(text);
    expect(p.placements).toEqual([{ place: kind, near: kind === 'stone_keep' ? VILLAGE_CENTRE_REF : first }]);
    expect(p.intents).toEqual([]);
  });

  it.each([['build a mine'], ['let\'s build a mine'], ['make a mine']])('"%s" places a mine', async (text) => {
    const p = await plan(text);
    expect(p.placements).toEqual([{ place: 'mine', near: first }]);
    expect(p.intents).toEqual([]);
  });

  it('"mine some stone" is still gathering, not a placement', async () => {
    const p = await plan('mine some stone');
    expect(p.placements).toEqual([]);
    expect(p.intents.map((i) => i.action)).toContain('gather_stone');
  });

  it.each([['build a castle'], ['let\'s build a castle'], ['build a fort'], ['raise a fortress']])('"%s" places a stone keep near the village centre', async (text) => {
    const withTown = situation([{ id: 'i1', text, progress: {} }], [...situation([]).landmarks, { id: 'town_9', kind: 'town', center: { x: 20, y: 20 } }]);
    expect((await plan('', {}, withTown)).placements).toEqual([{ place: 'stone_keep', near: 'town_9' }]);
    const freshPlan = await plan(text);
    expect(freshPlan.placements).toEqual([{ place: 'stone_keep', near: VILLAGE_CENTRE_REF }]);
    const fresh = World.generate({ seed: 3, villagerCount: 6 });
    const centrePlacement = fresh.previewPlacement({ placeable: 'stone_keep', near: fresh.snapshot().start, source: 'director' });
    expect(centrePlacement.ok).toBe(true);
    expect(fresh.submitDirectorPlan(freshPlan).placements).toEqual([expect.objectContaining({ accepted: true, tiles: centrePlacement.ok ? centrePlacement.tiles : [] })]);
  });

  it('"a watchtower near the bridge" is a watchtower, by the stream, not another bridge', async () => {
    const p = await plan('a watchtower near the bridge');
    expect(p.placements).toEqual([{ place: 'watchtower', near: expect.stringMatching(/^stream_/) as unknown as string }]);
  });

  it('"put some chickens by the farm" places chickens near the farm, a few over several plans', async () => {
    const withFarm = situation([{ id: 'i1', text: 'put some chickens by the farm', progress: {} }], [...situation([]).landmarks, { id: 'farm_1', kind: 'farm', center: { x: 10, y: 10 } }]);
    expect((await plan('', {}, withFarm)).placements).toEqual([{ place: 'chicken', near: 'farm_1' }]);
    const two = { ...withFarm, instructions: [{ id: 'i1', text: 'put some chickens by the farm', progress: { 'place:chicken': 2, 'built:chicken': 2 } }] };
    expect((await plan('', {}, two)).placements).toEqual([{ place: 'chicken', near: 'farm_1' }]);
    const done = { ...withFarm, instructions: [{ id: 'i1', text: 'put some chickens by the farm', progress: { 'place:chicken': 3, 'built:chicken': 3 } }] };
    expect(await plan('', {}, done)).toMatchObject({ placements: [], completed: ['i1'] });
  });

  it('the other animals: "two sheep near forest_2", "a dog", "ducks on the pond"', async () => {
    expect((await plan('put two sheep near forest_2')).placements).toEqual([{ place: 'sheep', near: 'forest_2' }]);
    expect((await plan('add a dog')).placements).toEqual([{ place: 'dog', near: first }]);
    const pond = world.landmarks().find((l) => l.kind === 'pond' || l.kind === 'lake' || l.kind === 'stream');
    const p = await plan(`add ducks on the ${pond?.kind ?? 'stream'}`);
    expect(p.placements).toEqual([{ place: 'duck', near: expect.stringMatching(new RegExp(`^${pond?.kind ?? 'stream'}_`)) as unknown as string }]);
  });

  it('a farming village adds a few chickens to the farm once it is fenced, and not before', async () => {
    const text = 'build a farming village by the stream';
    const base = { 'place:bridge': 1, 'built:bridge': 1, 'place:farm_plot': 1, 'built:farm_plot': 1, 'place:hut': 2, 'built:hut': 2, 'place:well': 1, 'built:well': 1, 'place:road': 1, 'built:road': 1 };
    const withFarm = situation([{ id: 'i1', text, progress: base }], [...situation([]).landmarks, { id: 'farm_1', kind: 'farm', center: { x: 10, y: 10 } }]);
    // The fence goes first; the chickens wait for it.
    expect((await plan('', {}, withFarm)).placements.map((x) => x.place)).toEqual(['fence']);
    const fenced = { ...withFarm, instructions: [{ id: 'i1', text, progress: { ...base, 'place:fence': 1, 'built:fence': 1 } }] };
    expect((await plan('', {}, fenced)).placements).toEqual([{ place: 'chicken', near: 'farm_1' }]);
    const stocked = { ...withFarm, instructions: [{ id: 'i1', text, progress: { ...base, 'place:fence': 1, 'built:fence': 1, 'place:chicken': 3, 'built:chicken': 3 } }] };
    expect(await plan('', {}, stocked)).toMatchObject({ placements: [], completed: ['i1'] });
  });
});

describe('end to end against a real world', () => {
  it('the director builds a fountain and puts chickens by a farm; animals appear at once and the instruction completes', async () => {
    const w = World.generate({ seed: 3, villagerCount: 6 });
    const time = new ManualTime(Date.UTC(2026, 11, 6, 9));
    const director = new Director({ world: w, model: new ScriptedDirectorModel(), clock: time, scheduler: time, settings: { followUpGapMs: 2_000 } });
    const anchor = w.villagers()[0]?.id ?? '';
    // A farm to put them by, there at once.
    expect(w.place({ placeable: 'farm_plot', near: anchor, source: 'user' })).toMatchObject({ accepted: true });
    w.completeConstructionNow();
    const farm = w.landmarks().find((l) => l.kind === 'farm');
    expect(farm).toBeDefined();
    director.instruct('put some chickens by the farm');
    director.instruct('add a fountain');
    director.play();
    for (let t = 0; t < 20 * 60_000 && director.instructions().length > 0; t += 100) {
      w.step(100);
      time.advance(100);
      await director.settle();
      if (t === 39_900) {
        expect(director.status().buildingPlacements).toBe(1);
        expect(w.animals().filter((a) => a.species === 'chicken')).toHaveLength(1);
      }
    }
    expect(w.animals().filter((a) => a.species === 'chicken')).toHaveLength(3);
    expect(w.sites().some((s) => s.site?.placeable === 'fountain') || w.features().some((f) => f.kind === 'fountain')).toBe(true);
    // Placed at once counts as built, so the standing instruction is finished and dropped.
    expect(director.instructions().some((i) => i.text === 'put some chickens by the farm')).toBe(false);
    director.dispose();
  });
});
