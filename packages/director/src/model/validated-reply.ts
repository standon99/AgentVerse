import { addUsage, NO_USAGE, readPlanReply, type TokenUsage } from '../plan.js';
import type { PlanFailureKind, PlanRequest, PlanResult } from './director-model.js';

/** One request to a backend: its text reply, or why there is none. */
export type SendResult =
  | { readonly ok: true; readonly text: string; readonly usage: TokenUsage }
  | { readonly ok: false; readonly kind: PlanFailureKind; readonly message: string; readonly usage: TokenUsage };

/**
 * Sends the request, checks the reply against the full schema, and on an invalid reply asks once
 * more with the problems spelled out. Small models produce well-formed but wrong answers often
 * enough that one corrective retry pays for itself; a second rarely does. Transport failures are
 * not retried here: the Claude SDK already retries what is worth retrying, and a local server that
 * is down will still be down a moment later.
 */
export async function planWithOneRetry(request: PlanRequest, send: (userText: string) => Promise<SendResult>): Promise<PlanResult> {
  let usage = NO_USAGE;
  let calls = 0;
  let userText = request.context;
  let problems: readonly string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const sent = await send(userText);
    calls++;
    usage = addUsage(usage, sent.usage);
    if (!sent.ok) return { ok: false, kind: sent.kind, message: sent.message, usage, calls };
    const read = readPlanReply(sent.text, request.schema);
    if (read.ok) return { ok: true, plan: read.plan, usage, calls };
    problems = read.problems;
    userText = `${request.context}\n\n${correction(problems)}`;
  }
  return { ok: false, kind: 'invalid_plan', message: `The model's plan did not match the format twice: ${problems.join('; ')}`, usage, calls };
}

export function correction(problems: readonly string[]): string {
  return `Your previous reply was not usable: ${problems.join('; ')}. Reply again with only the JSON object, using only the ids listed above.`;
}
