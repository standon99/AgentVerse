import type { AgentEvent, PermissionDecision, PermissionRequestId, VillagerId } from '@agent-village/protocol';
import type { ToolCall, TrustContext, TrustJudgement, TrustPolicy } from './trust/trust-policy.js';

export interface PermissionBrokerOptions {
  readonly villagerId: VillagerId;
  readonly policy: TrustPolicy;
  /** Read on every call, so a trust change applies to the next tool call without a restart. */
  readonly context: () => TrustContext;
  readonly emit: (event: AgentEvent) => void;
  readonly newId: () => PermissionRequestId;
}

export interface AuthorizeOptions {
  /**
   * Ask the user even when the policy would allow. Used when the provider itself insists on a
   * prompt (for example a destructive command its own checks flagged after our hook allowed it).
   */
  readonly forceAsk?: boolean;
  /** Aborts a pending question; the call is then denied. */
  readonly signal?: AbortSignal;
}

interface Pending {
  readonly resolve: (decision: PermissionDecision) => void;
}

/**
 * The single path every provider's tool calls go through: judge with the trust policy, emit
 * `permission-request` when the policy asks, wait for `resolve`, and emit `permission-resolved`
 * for every call that was asked or denied. Allowed-without-asking calls produce no event.
 */
export class PermissionBroker {
  private readonly pending = new Map<PermissionRequestId, Pending>();

  constructor(private readonly options: PermissionBrokerOptions) {}

  /** The policy's view of a call, without side effects. */
  judge(call: ToolCall): TrustJudgement {
    return this.options.policy.judge(call, this.options.context());
  }

  /** Emits the automatic denial for a call the policy refused. */
  recordAutomaticDenial(judgement: TrustJudgement): PermissionDecision {
    const decision: PermissionDecision = { behavior: 'deny', message: denialMessage(judgement) };
    this.options.emit({
      type: 'permission-resolved',
      villagerId: this.options.villagerId,
      requestId: this.options.newId(),
      decision,
      automatic: true,
    });
    return decision;
  }

  /** Judges a call and, when needed, waits as long as it takes for the user's answer. */
  async authorize(call: ToolCall, options: AuthorizeOptions = {}): Promise<PermissionDecision> {
    const judgement = this.judge(call);
    if (judgement.verdict === 'deny') return this.recordAutomaticDenial(judgement);
    if (judgement.verdict === 'allow' && options.forceAsk !== true) return { behavior: 'allow' };
    return this.ask(call, judgement, options.signal);
  }

  /** Answers a pending request. Returns false for unknown ids, which are ignored. */
  resolve(requestId: PermissionRequestId, decision: PermissionDecision): boolean {
    const entry = this.pending.get(requestId);
    if (entry === undefined) return false;
    this.pending.delete(requestId);
    this.options.emit({ type: 'permission-resolved', villagerId: this.options.villagerId, requestId, decision, automatic: false });
    entry.resolve(decision);
    return true;
  }

  /** Denies everything still waiting, for interrupt and close. */
  cancelAll(message: string): void {
    for (const [requestId, entry] of [...this.pending]) {
      this.pending.delete(requestId);
      const decision: PermissionDecision = { behavior: 'deny', message };
      this.options.emit({ type: 'permission-resolved', villagerId: this.options.villagerId, requestId, decision, automatic: true });
      entry.resolve(decision);
    }
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  private ask(call: ToolCall, judgement: TrustJudgement, signal?: AbortSignal): Promise<PermissionDecision> {
    const id = this.options.newId();
    const detail = composeDetail(judgement);
    return new Promise<PermissionDecision>((resolve) => {
      this.pending.set(id, { resolve });
      this.options.emit({
        type: 'permission-request',
        villagerId: this.options.villagerId,
        request: {
          id,
          toolName: call.toolName,
          summary: judgement.summary,
          ...(detail !== undefined ? { detail } : {}),
          risk: judgement.risk,
        },
      });
      signal?.addEventListener(
        'abort',
        () => {
          const entry = this.pending.get(id);
          if (entry === undefined) return;
          this.pending.delete(id);
          const decision: PermissionDecision = { behavior: 'deny', message: 'The request was cancelled.' };
          this.options.emit({ type: 'permission-resolved', villagerId: this.options.villagerId, requestId: id, decision, automatic: true });
          entry.resolve(decision);
        },
        { once: true },
      );
    });
  }
}

function composeDetail(j: TrustJudgement): string | undefined {
  if (j.reasons.length === 0) return j.detail;
  const why = `Why this asks: ${j.reasons.join('; ')}.`;
  return j.detail !== undefined ? `${j.detail}\n\n${why}` : why;
}

function denialMessage(j: TrustJudgement): string {
  const why = j.reasons.length > 0 ? j.reasons.join('; ') : 'not permitted';
  return `Refused by the village trust policy: ${why}.`;
}
