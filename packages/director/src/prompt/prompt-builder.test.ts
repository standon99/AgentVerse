import { describe, expect, it } from 'vitest';
import { World } from '@agentverse/sim';
import { buildPrompt, estimateTokens, type PromptInput } from './prompt-builder.js';

function input(world: World, overrides: Partial<PromptInput> = {}): PromptInput {
  return { description: world.describeActions(), placeables: world.describePlaceables(), lastPlacements: [], theme: '', instructions: [], lastOutcomes: [], since: [], digest: world.digest(), ...overrides };
}

describe('buildPrompt', () => {
  const world = World.generate({ seed: 3, villagerCount: 6 });

  it('puts role, rules, the whole catalogue and the reply format in the stable system text', () => {
    const { system } = buildPrompt(input(world));
    expect(system).toMatch(/^You direct a simulated village/);
    // Working around the user, and why refusals happen.
    expect(system).toContain('never touch what the user protected, never assign a BUSY(...) villager (it is doing real work for the user)');
    expect(system).toContain('refuses what is impossible; refusals come back to you as feedback');
    expect(system).toContain('Never repeat a refused intent or placement unchanged');
    // Placing: what and roughly where; the world does the rest.
    expect(system).toContain('pick a placeable id and use landmarks for easy siting');
    expect(system).toContain('For exact spots or layouts use {"at":{x,y}} on open tiles in the map');
    expect(system).toContain('never send them to build');
    for (const p of world.describePlaceables().placeables) expect(system).toContain(`- ${p.id} ${p.size} [${p.where}]`);
    // Landmarks, "nearest", splitting work, empty plans, completion.
    expect(system).toContain('A landmark target means the nearest suitable thing there');
    expect(system).toContain('Omit the target on none=nearest actions');
    expect(system).toContain('the digest ends with a map: read x down the column header, y at the left');
    expect(system).toContain('Split work across villagers');
    expect(system).toContain('Return {"intents":[],"placements":[]} when nothing needs doing');
    expect(system).toContain('id in "completed" only when it is fully done');
    // The sim's own explanation of target forms is passed through.
    expect(system).toContain(world.describeActions().targetHelp);
    expect(system).toMatch(/- signpost .*belongs at a junction/);
    for (const a of world.describeActions().actions) expect(system).toContain(`- ${a.id} ${a.seconds}s`);
    expect(system).toContain('2 stone + 1 wood');
    expect(system).toContain('Reply format:');
  });

  it('keeps the system text identical across calls whatever changes, so it caches', () => {
    const a = buildPrompt(input(world));
    const other = World.generate({ seed: 4, villagerCount: 6 });
    const b = buildPrompt(input(other, { theme: 'medieval', instructions: [{ id: 'i1', text: 'dam it', progress: {} }], since: ['x'] }));
    const heading = 'Map (one character per tile; columns x, rows y):';
    expect(a.context).toContain(heading);
    expect(b.context).toContain(heading);
    expect(b.context.slice(b.context.indexOf(heading))).not.toBe(a.context.slice(a.context.indexOf(heading)));
    expect(a.system).not.toContain(heading);
    expect(b.system).toBe(a.system);
  });

  it('orders the changing context: theme, instructions with progress, feedback, then the digest', () => {
    const { context } = buildPrompt(
      input(world, {
        theme: 'a quiet medieval village',
        instructions: [{ id: 'i3', text: 'dam the stream by forest_2', progress: { chop_tree: 2 } }],
        lastOutcomes: [
          { intent: { villager: 'mia', action: 'chop_tree', target: { landmark: 'forest_2' } }, status: 'accepted', message: 'Mia will chop a tree' },
          { intent: { villager: 'tom', action: 'build_dam', target: { landmark: 'stream_1' } }, status: 'rejected', code: 'missing_resources', message: 'Tom needs 2 wood' },
          { intent: { villager: 'ada', action: 'fish' }, status: 'repeat', message: 'refused last time: no water' },
        ],
        since: ['Mia chopped down the tree at 12,5 (+2 wood)'],
      }),
    );
    const order = ['Theme from the user', 'i3: "dam the stream by forest_2" | chop_tree x2', 'Your last plan: started mia chop_tree @forest_2', 'Since then:', 'World now:'].map((s) => context.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(context).toContain('tom build_dam @stream_1: REFUSED missing_resources - Tom needs 2 wood');
    expect(context).toContain('ada fish: NOT SENT, you repeated a refused intent');
    expect(context.endsWith(world.digest())).toBe(true);
  });

  it('says so when there is no theme and no instruction', () => {
    const { context } = buildPrompt(input(world));
    expect(context).toContain('Theme: none set');
    expect(context).toContain('Standing instructions: none.');
  });

  it.each([[64, 40], [72, 45]])('budgets both typical and busy 30-villager prompts at %i by %i', (width, height) => {
    const big = World.generate({ seed: 'digest', width, height, villagerCount: 30 });
    big.step(10 * 60_000);
    const villagers = big.villagers();
    const prompt = buildPrompt(
      input(big, {
        theme: 'a quiet medieval village with tidy fields, a mill pond and woods kept thin near the houses',
        instructions: [
          { id: 'i1', text: 'dam the stream by forest_2 so a mill pond forms', progress: { chop_tree: 2, gather_stone: 1 } },
          { id: 'i2', text: 'replant the forest north of the lake', progress: { plant_sapling: 4 } },
          { id: 'i3', text: 'everyone fish at the lake at dusk', progress: {} },
        ],
        lastOutcomes: villagers.slice(0, 12).map((v, i) => ({
          intent: { villager: v.id, action: 'chop_tree', target: { landmark: 'forest_1' } },
          status: i % 3 === 0 ? ('rejected' as const) : ('accepted' as const),
          code: 'target_reserved',
          message: `${v.name} will chop a tree: tree at 12,${i} after a 7-step walk`,
        })),
        since: villagers.slice(0, 8).map((v) => `${v.name} chopped down the tree at 12,5 (+2 wood)`),
      }),
    );
    const system = estimateTokens(prompt.system);
    const context = estimateTokens(prompt.context);
    // A typical call: one instruction, a short last plan.
    const typical = buildPrompt(
      input(big, {
        theme: 'a quiet medieval village',
        instructions: [{ id: 'i1', text: 'dam the stream by forest_2', progress: { chop_tree: 1 } }],
        lastOutcomes: [{ intent: { villager: villagers[0]?.id ?? '', action: 'chop_tree', target: { landmark: 'forest_1' } }, status: 'accepted', message: 'ok' }],
        since: ['Mia chopped down the tree at 12,5 (+2 wood)'],
      }),
    );
    const typicalContext = estimateTokens(typical.context);
    // Recorded for the report (run with --silent=false); the meter records the API's real counts.
    console.info(
      `prompt size, ${width}x${height}, 30 villagers: system ${prompt.system.length} chars ~${system} tokens; busy context ${prompt.context.length} chars ~${context} tokens (total ~${system + context}); ` +
        `typical context ${typical.context.length} chars ~${typicalContext} tokens (total ~${system + typicalContext})`,
    );
    // The map, coordinates and map rules add at most 1,200 estimated tokens to the old budgets.
    const mapBudget = width === 64 ? 1000 : 1200;
    expect(system + context).toBeLessThan(4800 + mapBudget);
    expect(system + typicalContext).toBeLessThan(4500 + mapBudget);
    // Above the 512-token minimum Haiku 5.5 needs before it caches a prefix.
    expect(system).toBeGreaterThan(512);
  });
});
