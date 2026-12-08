import type { ActionDescription, ActionSummary, PlaceableDescription, PlaceableSummary } from '@agentverse/sim';
import { describeIntent, describePlacement, MAX_PLACEMENTS } from '../plan.js';
import type { InstructionView, IntentOutcome, PlacementOutcome } from '../model/director-model.js';

/**
 * The fixed part of the system text. Nothing in it varies between calls or worlds, so together
 * with the catalogues (which vary only when the code does) it forms a byte-identical prefix the
 * Claude API can serve from its prompt cache.
 *
 * Every decision it asks of the model is a choice from a short list: which villager, which action,
 * which placeable, which landmark. The world does the geometry and the bookkeeping, which is what
 * lets a small local model drive a growing town.
 */
const ROLE_AND_RULES = `You direct a simulated village with scripted life. Assign tasks and builds. Reply with JSON only. The simulation refuses what is impossible; refusals come back to you as feedback.

Rules:
1. The user comes first: never touch what the user protected, never assign a BUSY(...) villager (it is doing real work for the user), and leave [user] tasks alone.
2. Idle villagers and plain activities (scripted life) are free to assign. [director] is your earlier task still running; leave it unless plans changed.
3. At most one intent per villager. Oldest instructions first. Use the theme for spare villagers. Leave villagers be when idle.
4. A landmark target means the nearest suitable thing there; pick landmarks near the villager. Omit the target on none=nearest actions. For exact tiles, the digest ends with a map: read x down the column header, y at the left. Top left is 0,0.
5. Split work across villagers and places. Items stay with whoever gathered them, so a builder gathers the costs first (dam: chop, gather stone, build), one step per plan.
6. Never repeat a refused intent or placement unchanged: change villager, place or step, or wait.
7. Return {"intents":[],"placements":[]} when nothing needs doing, including while earlier tasks run.
8. List an instruction id in "completed" only when it is fully done.
9. "note": one short sentence to the user.
10. For "placements", pick a placeable id and use landmarks for easy siting: {"near":place}, {"from":place,"to":place} (roads, walls, fences), {"around":place} (walls, fences). For exact spots or layouts use {"at":{x,y}} on open tiles in the map. The world adds bridges and gates. Idle villagers build sites; never send them to build. At most ${MAX_PLACEMENTS} placements; check "Being built" for duplicates.
11. Water blocks walking; only bridges and dams cross it.`;

const REPLY_FORMAT = `Reply format: {"intents":[{"villager":id,"action":id,"target":{...}}],"placements":[{"place":id,"near":place}],"note":"...","completed":["i1"]}. Use only villager, action, placeable and landmark ids that appear in this prompt.`;

export interface PromptInput {
  readonly description: ActionDescription;
  readonly placeables: PlaceableDescription;
  readonly theme: string;
  readonly instructions: readonly InstructionView[];
  /** What happened to the previous plan's intents. */
  readonly lastOutcomes: readonly IntentOutcome[];
  /** What happened to the previous plan's placements. */
  readonly lastPlacements: readonly PlacementOutcome[];
  /** Results of earlier director tasks and builds since the previous plan ("Mia chopped down the tree ..."). */
  readonly since: readonly string[];
  readonly digest: string;
}

export interface BuiltPrompt {
  /** Stable: role, rules, catalogues, reply format. */
  readonly system: string;
  /** Changing: theme, custom placeables, instructions, feedback, digest. */
  readonly context: string;
}

/** Feedback kept per prompt; older lines matter less than the tokens they cost. */
const MAX_REFUSED = 6;
const MAX_SINCE = 6;

/** Builds the director's prompt: stable system text first, changing context last. */
export function buildPrompt(input: PromptInput): BuiltPrompt {
  return { system: buildSystem(input.description, input.placeables), context: buildContext(input) };
}

/**
 * Stock placeables belong in the stable system text. The user's custom kinds change as they are
 * added and used (the list is ordered by recent use), so they go in the context instead and the
 * cached prefix survives.
 */
export function buildSystem(description: ActionDescription, placeables: PlaceableDescription): string {
  const actions = description.actions.map(actionLine).join('\n');
  const stock = placeables.placeables.filter((p) => p.custom !== true).map(placeableLine).join('\n');
  return [
    ROLE_AND_RULES,
    `Actions (id seconds [targets]; requires; costs; yields: what it does):\n${actions}`,
    description.targetHelp,
    // The catalogue's own help paragraph repeats rule 10, so only the list goes in.
    `Placeables (id size [where]; cost per piece; work per piece: what it is):\n${stock}`,
    REPLY_FORMAT,
  ].join('\n\n');
}

function actionLine(a: ActionSummary): string {
  const parts = [`${a.id} ${a.seconds}s [${a.target}]`];
  // "Room to carry" holds for nearly every gathering action; a refusal says so when it bites.
  // Likewise the water-protection check, which rule 1 already covers.
  const requires = (a.requires ?? []).filter((r) => !r.startsWith('room to carry') && !r.startsWith('the change in water'));
  if (requires.length > 0) parts.push(`requires ${requires.join(', ')}`);
  if (a.costs !== undefined && a.id !== 'campfire') parts.push(`costs ${Object.entries(a.costs).map(([k, n]) => `${n} ${k}`).join(' + ')}`);
  parts.push(`yields ${a.yields}: ${firstSentence(a.description)}`);
  return `- ${parts.join('; ')}`;
}

function placeableLine(p: PlaceableSummary): string {
  const cost = p.cost === undefined ? 'free' : Object.entries(p.cost).map(([k, n]) => `${n} ${k}`).join(' + ');
  const description = firstSentence(p.description).replace(/; appears at once\.$/, '.');
  return `- ${p.id} ${p.size} [${p.where}]; ${p.instant === true ? 'appears at once' : `${cost}; ${p.workSeconds}s`}: ${[description, ...(p.siting ?? [])].join(' ')}`;
}

/** The catalogue's first sentence says what a thing does; the rest is advice the rules already give. */
function firstSentence(text: string): string {
  const m = /^.*?[.!?](?=\s|$)/.exec(text);
  return m === null ? text : m[0];
}

function buildContext(input: PromptInput): string {
  const lines: string[] = [];
  const theme = input.theme.trim();
  lines.push(theme === '' ? 'Theme: none set; keep village life calm and natural.' : `Theme from the user (steer choices by it): ${theme}`);
  const custom = input.placeables.placeables.filter((p) => p.custom === true);
  if (custom.length > 0) {
    lines.push("The user's own placeables (place them like the others):");
    for (const p of custom) lines.push(placeableLine(p));
  }
  if (input.placeables.moreCustom > 0) lines.push(`(+${input.placeables.moreCustom} more custom kinds, rarely used; not listed)`);
  if (input.instructions.length === 0) {
    lines.push('Standing instructions: none.');
  } else {
    lines.push('Standing instructions from the user, oldest first (id: text | your progress since it was given):');
    for (const i of input.instructions) {
      const progress = Object.entries(i.progress).map(([a, n]) => `${a} x${n}`).join(', ');
      lines.push(`${i.id}: ${JSON.stringify(i.text)} | ${progress === '' ? 'nothing yet' : progress}`);
    }
  }
  // Started tasks also show in the digest as [director], so one line names them; each refusal gets
  // its own line with the sim's reason, which is what the model has to learn from.
  const started = input.lastOutcomes.filter((o) => o.status === 'accepted').map((o) => describeIntent(o.intent));
  const refused = input.lastOutcomes.filter((o) => o.status !== 'accepted');
  if (input.lastOutcomes.length > 0) lines.push(`Your last plan: ${started.length === 0 ? 'nothing started' : `started ${started.join(', ')}`}`);
  for (const o of refused.slice(0, MAX_REFUSED)) lines.push(`- ${refusalLine(o)}`);
  if (refused.length > MAX_REFUSED) lines.push(`- (+${refused.length - MAX_REFUSED} more refused)`);
  const placed = input.lastPlacements.filter((o) => o.status === 'accepted');
  if (placed.length > 0) lines.push(`Your last placements: ${placed.map((o) => `${describePlacement(o.placement)} -> ${o.message}`).join('; ')}`);
  for (const o of input.lastPlacements.filter((x) => x.status !== 'accepted').slice(0, MAX_REFUSED)) {
    const what = describePlacement(o.placement);
    lines.push(o.status === 'repeat' ? `- ${what}: NOT SENT, you repeated a refused placement (${o.message})` : `- ${what}: REFUSED ${o.code ?? ''} - ${o.message}`);
  }
  if (input.since.length > 0) lines.push(`Since then: ${input.since.slice(-MAX_SINCE).join('; ')}`);
  lines.push('World now:');
  lines.push(input.digest);
  return lines.join('\n');
}

function refusalLine(o: IntentOutcome): string {
  const what = describeIntent(o.intent);
  if (o.status === 'repeat') return `${what}: NOT SENT, you repeated a refused intent (${o.message})`;
  return `${what}: REFUSED ${o.code ?? ''} - ${o.message}`;
}

/**
 * A rough token count for sizing and budgeting before a call: about 3.5 characters a token for
 * this mix of English, ids and numbers. Haiku 5.5's tokenizer counts about 30% more than older
 * Claude tokenizers, so treat this as a floor; the meter records the API's real counts.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}
