import type { JsonSchema, JsonValue } from '@agent-village/sim';
import { checkJsonSchema } from './schema/json-schema-check.js';

/**
 * One intent in the sim's director-plan wire shape (`World.submitDirectorPlan` reads exactly
 * this). Targets use the short forms the sim documents: `{landmark}`, `{x, y}`, `{villager}`,
 * `{feature}`.
 */
export interface PlanIntent {
  readonly villager: string;
  readonly action: string;
  readonly target?: PlanTarget;
}

export type PlanTarget =
  | { readonly landmark: string }
  | { readonly x: number; readonly y: number }
  | { readonly villager: string }
  | { readonly feature: string };

/** What every model returns: the sim's plan plus what the director needs around it. */
export interface DirectorPlan {
  readonly intents: readonly PlanIntent[];
  /** One short sentence for the user. May be empty. */
  readonly note: string;
  /** Ids of standing instructions the model judges finished. */
  readonly completed: readonly string[];
}

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

export const NO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

export function totalTokens(u: TokenUsage): number {
  return u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens;
}

/** Longest note kept; models asked for one sentence sometimes write a paragraph. */
export const MAX_NOTE_LENGTH = 200;

/**
 * The reply schema: the sim's intent list (whose villager, action and target fields enumerate
 * what exists now) plus a note and the completed instruction ids. Every field is required, which
 * small models follow more reliably than optional ones. `completed` is a plain string list rather
 * than an enumeration of ids so the schema, and with it the provider's compiled grammar and the
 * prompt cache, does not change whenever an instruction is added.
 */
export function buildPlanSchema(intentSchema: JsonSchema): JsonSchema {
  const props = intentSchema['properties'];
  const intents = isRecord(props) ? (props['intents'] as JsonValue | undefined) : undefined;
  if (intents === undefined) throw new Error('The sim intent schema has no "intents" property.');
  return {
    type: 'object',
    additionalProperties: false,
    required: ['intents', 'note', 'completed'],
    properties: {
      intents,
      note: { type: 'string' },
      completed: { type: 'array', items: { type: 'string' } },
    },
  };
}

export type ReadReply = { readonly ok: true; readonly plan: DirectorPlan } | { readonly ok: false; readonly problems: readonly string[] };

/**
 * Parses a model's text reply and checks it against the full plan schema. Tolerates what local
 * models wrap around JSON (a `<think>` block, a Markdown fence), and nothing else.
 */
export function readPlanReply(text: string, schema: JsonSchema): ReadReply {
  const json = extractJson(text);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, problems: ['the reply is not valid JSON'] };
  }
  const problems = checkJsonSchema(value, schema);
  if (problems.length > 0) return { ok: false, problems: problems.slice(0, 8) };
  const v = value as { intents: PlanIntent[]; note: string; completed: string[] };
  return { ok: true, plan: { intents: v.intents, note: v.note.trim().slice(0, MAX_NOTE_LENGTH), completed: v.completed } };
}

function extractJson(text: string): string {
  let t = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  if (fence?.[1] !== undefined) t = fence[1];
  return t;
}

/** "mia chop_tree @forest_2" — the compact form used in feedback lines and repeat detection. */
export function describeIntent(i: PlanIntent): string {
  return `${i.villager} ${i.action}${i.target === undefined ? '' : ` @${describeTarget(i.target)}`}`;
}

export function describeTarget(t: PlanTarget): string {
  if ('landmark' in t) return t.landmark;
  if ('villager' in t) return `villager:${t.villager}`;
  if ('feature' in t) return t.feature;
  return `${t.x},${t.y}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
