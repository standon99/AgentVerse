import type { Point, VillagerView } from '@agent-village/sim';
import { describeIntent, describePlacement, MAX_PLACEMENTS, NO_USAGE, type PlanIntent, type PlanPlacement, type PlanTarget } from '../plan.js';
import { planBuild, readBuildInstruction } from './scripted-builder.js';
import type { DirectorModel, InstructionView, PlanRequest, PlanResult, PlanSituation } from './director-model.js';

/** What one clause of an instruction asks for, read by keywords. */
interface Clause {
  readonly action: string;
  /** A landmark named outright ("forest_2"). */
  readonly landmarkId: string | null;
  /** A kind of place ("the lake"). */
  readonly kind: string | null;
  /** "by forest_2": pick the place of `kind` nearest this landmark. */
  readonly nearId: string | null;
  readonly everyone: boolean;
  readonly count: number | null;
  readonly villagerIds: readonly string[];
}

/** Keyword to action, first match wins; order matters ("remove the dam" before "dam"). */
const VERBS: readonly (readonly [RegExp, string])[] = [
  [/\b(remove|take apart|tear down|break|undam)\b.*\bdams?\b|\bundam\b/, 'remove_dam'],
  [/\bdam\b/, 'build_dam'],
  [/\b(sow|seed)/, 'sow'],
  [/\bharvest/, 'harvest'],
  [/\b(re)?plant|\bsaplings?\b|\breforest/, 'plant_sapling'],
  [/\bstumps?\b/, 'clear_stump'],
  [/\b(chop|cut|fell|log|lumber|clear)\b|\bwood\b/, 'chop_tree'],
  [/\b(stone|stones|quarry|mine|mining)\b/, 'gather_stone'],
  [/\b(berry|berries|forage|foraging)\b/, 'forage'],
  [/\bfish/, 'fish'],
  [/\b(celebrate|celebration|party|dance|cheer)\b/, 'celebrate'],
  [/\b(campfire|bonfire|fire)\b/, 'campfire'],
  [/\b(rest|sleep|nap)\b/, 'rest'],
  [/\b(wander|explore|stroll)\b/, 'wander'],
  [/\b(go to|gather at|meet at|visit|head to)\b/, 'go_to'],
];

const KIND_WORDS: readonly (readonly [RegExp, string])[] = [
  [/\b(forest|woods|trees?)\b/, 'forest'],
  [/\blake\b/, 'lake'],
  [/\bpond\b/, 'pond'],
  [/\b(stream|river|creek|brook)\b/, 'stream'],
  [/\b(rocks|quarry|boulders)\b/, 'rocks'],
  [/\b(clearing|meadow)\b/, 'clearing'],
  [/\bspring\b/, 'spring'],
];

/** The place an action naturally happens when the text names none. */
const DEFAULT_KIND: Readonly<Record<string, string>> = { chop_tree: 'forest', gather_stone: 'rocks', fish: 'lake', build_dam: 'stream' };

/** How many of an action count as "done" when the text gives no number. */
const DEFAULT_COUNT: Readonly<Record<string, number>> = { build_dam: 1, remove_dam: 1, campfire: 1, go_to: 1 };

const NUMBER_WORDS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1, an: 1 };

const DAM_COST = { wood: 2, stone: 1 } as const;
const GATHERING = new Set(['chop_tree', 'gather_stone', 'build_dam']);

/**
 * A planner with no language model: reads instructions by keywords ("chop trees in forest_2",
 * "plant saplings", "dam the stream", "everyone fish at the lake") and plans from the structured
 * situation. Used for tests, demos and running with no key. It does what a model would for a dam:
 * one builder gathers 2 wood and 1 stone over several plans, then builds; it marks instructions
 * complete from their progress. It ignores the theme and leaves villagers alone when nothing is
 * asked, so with no instructions it never assigns anything.
 */
export class ScriptedDirectorModel implements DirectorModel {
  readonly label = 'scripted';
  readonly priceKey = 'scripted';

  plan(request: PlanRequest): Promise<PlanResult> {
    return Promise.resolve({ ok: true, plan: new ScriptedPlan(request.situation).build(), usage: NO_USAGE, calls: 1 });
  }
}

class ScriptedPlan {
  private readonly s: PlanSituation;
  private readonly intents: PlanIntent[] = [];
  private readonly placements: PlanPlacement[] = [];
  private readonly rejectedPlacements: Set<string>;
  private readonly notes: string[] = [];
  private readonly completed: string[] = [];
  private readonly taken = new Set<string>();
  private readonly rejected: Set<string>;

  constructor(situation: PlanSituation) {
    this.s = situation;
    this.rejected = new Set(situation.lastOutcomes.filter((o) => o.status !== 'accepted').map((o) => describeIntent(o.intent)));
    this.rejectedPlacements = new Set(situation.lastPlacements.filter((o) => o.status !== 'accepted').map((o) => describePlacement(o.placement)));
  }

  build(): { intents: PlanIntent[]; placements: PlanPlacement[]; note: string; completed: string[] } {
    for (const instruction of this.s.instructions) this.handle(instruction);
    const note = this.notes.length > 0 ? this.notes.join(' ') : this.s.instructions.length === 0 ? 'Nothing asked; villagers follow their own routines.' : 'Waiting for running tasks to finish.';
    return { intents: this.intents, placements: this.placements, note: note.slice(0, 200), completed: this.completed };
  }

  private handle(instruction: InstructionView): void {
    // Building: choose what and roughly where; the world and scripted life do the rest.
    const steps = readBuildInstruction(instruction.text, this.s);
    if (steps !== null) {
      const r = planBuild(steps, instruction, this.s, MAX_PLACEMENTS - this.placements.length, this.rejectedPlacements);
      this.placements.push(...r.placements);
      if (r.placements.length > 0) this.notes.push(`Placing: ${r.notes.join(' ')}`);
      if (r.done) {
        this.completed.push(instruction.id);
        this.notes.push(`Done: "${instruction.text}".`);
      }
      return;
    }
    const clauses = parseClauses(instruction.text, this.s);
    if (clauses.length === 0) {
      this.notes.push(`I do not understand "${instruction.text}".`);
      return;
    }
    let allDone = true;
    for (const clause of clauses) {
      const done = clause.action === 'build_dam' ? this.dam(instruction, clause) : this.simple(instruction, clause);
      allDone &&= done;
    }
    if (allDone) {
      this.completed.push(instruction.id);
      this.notes.push(`Done: "${instruction.text}".`);
    }
  }

  /** Assigns villagers to one repeated action until the count is reached. Returns whether it is done. */
  private simple(instruction: InstructionView, c: Clause): boolean {
    const goal = c.count ?? (c.everyone ? this.notBusy().length : (DEFAULT_COUNT[c.action] ?? 3));
    const done = instruction.progress[c.action] ?? 0;
    if (done >= goal) return true;
    const running = this.s.villagers.filter((v) => v.task?.source === 'director' && v.task.actionId === c.action).length;
    let remaining = c.everyone ? Infinity : goal - done - running;
    const target = this.targetFor(c, null);
    const place = target !== undefined && 'landmark' in target ? this.landmark(target.landmark) : undefined;
    const pool = c.villagerIds.length > 0 ? this.free().filter((v) => c.villagerIds.includes(v.id)) : this.free();
    const sorted = place === undefined ? pool : [...pool].sort((a, b) => dist(a, place.center) - dist(b, place.center));
    const names: string[] = [];
    for (const v of sorted) {
      if (remaining <= 0) break;
      if (this.assign({ villager: v.id, action: c.action, ...(target === undefined ? {} : { target }) })) {
        names.push(v.name);
        remaining--;
      }
    }
    if (names.length > 0) this.notes.push(`${names.join(', ')}: ${c.action.replace('_', ' ')}${target === undefined ? '' : ` at ${describeTargetShort(target)}`} (${done}/${goal === Infinity ? 'all' : goal} done).`);
    return false;
  }

  /** A dam needs one villager to carry 2 wood and 1 stone; gather first, then build. */
  private dam(instruction: InstructionView, c: Clause): boolean {
    if ((instruction.progress['build_dam'] ?? 0) >= 1) return true;
    // One step at a time: while the builder is out chopping or quarrying, wait for the result.
    if (this.s.villagers.some((v) => v.task?.source === 'director' && GATHERING.has(v.task.actionId))) return false;
    const streams = this.damSites(c);
    if (streams.length === 0) {
      this.notes.push('There is no stream to dam.');
      return false;
    }
    const pool = this.free().filter((v) => c.villagerIds.length === 0 || c.villagerIds.includes(v.id));
    const first = streams[0];
    if (pool.length === 0 || first === undefined) return false;
    const have = (v: VillagerView): number => Math.min(v.inventory['wood'] ?? 0, DAM_COST.wood) + Math.min(v.inventory['stone'] ?? 0, DAM_COST.stone);
    const builder = [...pool].sort((a, b) => have(b) - have(a) || dist(a, first.center) - dist(b, first.center))[0];
    if (builder === undefined) return false;
    const wood = builder.inventory['wood'] ?? 0;
    const stone = builder.inventory['stone'] ?? 0;
    const status = `${wood}/${DAM_COST.wood} wood, ${stone}/${DAM_COST.stone} stone`;
    if (wood < DAM_COST.wood) {
      const forest = this.nearestOfKind('forest', builder);
      if (this.assign({ villager: builder.id, action: 'chop_tree', ...(forest === undefined ? {} : { target: { landmark: forest.id } }) })) {
        this.notes.push(`${builder.name} chops wood for the dam (${status}).`);
      }
      return false;
    }
    if (stone < DAM_COST.stone) {
      const rocks = this.nearestOfKind('rocks', builder);
      if (this.assign({ villager: builder.id, action: 'gather_stone', ...(rocks === undefined ? {} : { target: { landmark: rocks.id } }) })) {
        this.notes.push(`${builder.name} gathers stone for the dam (${status}).`);
      }
      return false;
    }
    for (const site of streams) {
      if (this.assign({ villager: builder.id, action: 'build_dam', target: { landmark: site.id } })) {
        this.notes.push(`${builder.name} builds a dam on ${site.id}.`);
        return false;
      }
    }
    return false;
  }

  /** Streams (or a named water landmark) in order of preference: nearest to "by X" first. */
  private damSites(c: Clause): PlanSituation['landmarks'] {
    if (c.landmarkId !== null) {
      const named = this.landmark(c.landmarkId);
      if (named !== undefined && named.kind !== 'forest' && named.kind !== 'rocks' && named.kind !== 'clearing') return [named];
    }
    const anchor = c.nearId !== null ? this.landmark(c.nearId) : c.landmarkId !== null ? this.landmark(c.landmarkId) : undefined;
    const streams = this.s.landmarks.filter((l) => l.kind === 'stream');
    return anchor === undefined ? streams : [...streams].sort((a, b) => dist(a.center, anchor.center) - dist(b.center, anchor.center));
  }

  private targetFor(c: Clause, from: Point | null): PlanTarget | undefined {
    if (c.action === 'celebrate' || c.action === 'rest' || c.action === 'campfire' || c.action === 'wander') return undefined;
    if (c.landmarkId !== null) return { landmark: c.landmarkId };
    const kind = c.kind ?? DEFAULT_KIND[c.action];
    if (kind === undefined) return undefined;
    const anchor = c.nearId !== null ? this.landmark(c.nearId)?.center : from;
    const place = anchor === undefined || anchor === null ? this.s.landmarks.find((l) => l.kind === kind) : this.nearestOfKind(kind, anchor);
    return place === undefined ? undefined : { landmark: place.id };
  }

  /** Adds an intent unless the villager already has one this plan or the same intent was just refused. */
  private assign(intent: PlanIntent): boolean {
    if (this.taken.has(intent.villager) || this.rejected.has(describeIntent(intent))) return false;
    this.taken.add(intent.villager);
    this.intents.push(intent);
    return true;
  }

  private free(): VillagerView[] {
    return this.s.villagers.filter((v) => v.busy === null && (v.task === null || v.task.source === 'autonomy') && !this.taken.has(v.id));
  }

  private notBusy(): VillagerView[] {
    return this.s.villagers.filter((v) => v.busy === null);
  }

  private landmark(id: string): PlanSituation['landmarks'][number] | undefined {
    return this.s.landmarks.find((l) => l.id === id);
  }

  private nearestOfKind(kind: string, p: Point): PlanSituation['landmarks'][number] | undefined {
    let best: PlanSituation['landmarks'][number] | undefined;
    for (const l of this.s.landmarks) if (l.kind === kind && (best === undefined || dist(l.center, p) < dist(best.center, p))) best = l;
    return best;
  }
}

/** Splits an instruction into clauses ("dam the stream and replant the forest") and reads each. */
function parseClauses(text: string, s: PlanSituation): Clause[] {
  const lower = text.toLowerCase();
  const everyoneAll = /\b(everyone|everybody|all villagers|whole village)\b/.test(lower);
  const clauses: Clause[] = [];
  for (const part of lower.split(/\s*(?:,|;|\.|\band then\b|\bthen\b|\band\b|\balso\b)\s*/)) {
    const verb = VERBS.find(([re]) => re.test(part));
    if (verb === undefined) continue;
    const ids = s.landmarks.map((l) => l.id).filter((id) => new RegExp(`\\b${id}\\b`).test(part));
    const near = /\b(?:by|near|next to|beside)\s+([a-z]+_\d+)\b/.exec(part)?.[1] ?? null;
    const named = ids.find((id) => id !== near) ?? null;
    const kind = KIND_WORDS.find(([re]) => re.test(part.replace(/\b[a-z]+_\d+\b/g, '')))?.[1] ?? null;
    const villagerIds = s.villagers.filter((v) => new RegExp(`\\b(${escape(v.id)}|${escape(v.name.toLowerCase())})\\b`).test(part)).map((v) => v.id);
    clauses.push({
      action: verb[1],
      landmarkId: named,
      kind: named === null ? kind : null,
      nearId: near,
      everyone: everyoneAll || /\b(everyone|everybody|all)\b/.test(part),
      count: readCount(part.replace(/\b[a-z]+_\d+\b/g, '')),
      villagerIds,
    });
  }
  return clauses;
}

function readCount(part: string): number | null {
  const digits = /\b(\d{1,3})\b/.exec(part);
  if (digits?.[1] !== undefined) return Number(digits[1]);
  const word = /\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/.exec(part);
  return word?.[1] !== undefined ? (NUMBER_WORDS[word[1]] ?? null) : null;
}

function dist(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function describeTargetShort(t: PlanTarget): string {
  return 'landmark' in t ? t.landmark : 'x' in t ? `${t.x},${t.y}` : 'villager' in t ? t.villager : t.feature;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
