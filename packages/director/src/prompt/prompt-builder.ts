import type { ActionDescription, ActionSummary } from '@agent-village/sim';
import { describeIntent } from '../plan.js';
import type { InstructionView, IntentOutcome } from '../model/director-model.js';

/**
 * The fixed part of the system text. Nothing in it varies between calls or worlds, so together
 * with the catalogue (which varies only when the catalogue does) it forms a byte-identical prefix
 * the Claude API can serve from its prompt cache.
 */
const ROLE_AND_RULES = `You direct a simulated village. Villagers live on their own (scripted life); you give some of them tasks. Reply with JSON only. The simulation checks each intent and refuses what is impossible; refusals come back to you as feedback.

Rules:
1. The user comes first: never touch what the user protected, never assign a BUSY(...) villager (it is doing real work for the user), and leave [user] tasks alone.
2. Idle villagers and plain activities (scripted life) are free to assign. [director] is your earlier task still running; leave it unless plans changed.
3. At most one intent per villager. Standing instructions first, oldest first; the theme steers spare villagers. If nothing needs doing, leave villagers be.
4. A landmark target means the nearest suitable thing there; pick landmarks near the villager. Omit the target on none=nearest actions. Use x/y only when a landmark is too coarse.
5. Split work across villagers and places. Items stay with whoever gathered them, so a builder gathers the costs first (dam: chop, gather stone, build), one step per plan.
6. Never repeat a refused intent unchanged: change villager, place or step, or wait.
7. Return {"intents":[]} when nothing needs doing, including while your earlier tasks still run.
8. List an instruction id in "completed" only when it is fully done.
9. "note": one short sentence for the user on what you are doing.`;

const REPLY_FORMAT = `Reply format: {"intents":[{"villager":id,"action":id,"target":{...}}],"note":"...","completed":["i1"]}. Use only villager, action and landmark ids that appear in this prompt.`;

export interface PromptInput {
  readonly description: ActionDescription;
  readonly theme: string;
  readonly instructions: readonly InstructionView[];
  /** What happened to the previous plan's intents. */
  readonly lastOutcomes: readonly IntentOutcome[];
  /** Results of earlier director tasks since the previous plan ("Mia chopped down the tree ..."). */
  readonly since: readonly string[];
  readonly digest: string;
}

export interface BuiltPrompt {
  /** Stable: role, rules, catalogue, reply format. */
  readonly system: string;
  /** Changing: theme, instructions, feedback, digest. */
  readonly context: string;
}

/** Feedback kept per prompt; older lines matter less than the tokens they cost. */
const MAX_REFUSED = 6;
const MAX_SINCE = 6;

/** Builds the director's prompt: stable system text first, changing context last. */
export function buildPrompt(input: PromptInput): BuiltPrompt {
  return { system: buildSystem(input.description), context: buildContext(input) };
}

export function buildSystem(description: ActionDescription): string {
  const actions = description.actions.map(actionLine).join('\n');
  return `${ROLE_AND_RULES}\n\nActions (id seconds [targets]; requires; costs; yields: what it does):\n${actions}\n\n${description.targetHelp}\n\n${REPLY_FORMAT}`;
}

function actionLine(a: ActionSummary): string {
  const parts = [`${a.id} ${a.seconds}s [${a.target}]`];
  // "Room to carry" holds for nearly every gathering action; a refusal says so when it bites.
  const requires = (a.requires ?? []).filter((r) => !r.startsWith('room to carry'));
  if (requires.length > 0) parts.push(`requires ${requires.join(', ')}`);
  if (a.costs !== undefined) parts.push(`costs ${Object.entries(a.costs).map(([k, n]) => `${n} ${k}`).join(' + ')}`);
  parts.push(`yields ${a.yields}: ${firstSentence(a.description)}`);
  return `- ${parts.join('; ')}`;
}

/** The catalogue's first sentence says what an action does; the rest is advice the rules already give. */
function firstSentence(text: string): string {
  const m = /^.*?[.!?](?=\s|$)/.exec(text);
  return m === null ? text : m[0];
}

function buildContext(input: PromptInput): string {
  const lines: string[] = [];
  const theme = input.theme.trim();
  lines.push(theme === '' ? 'Theme: none set; keep village life calm and natural.' : `Theme from the user (steer choices by it): ${theme}`);
  if (input.instructions.length === 0) {
    lines.push('Standing instructions: none.');
  } else {
    lines.push('Standing instructions from the user, oldest first (id: text | your finished actions since it was given):');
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
