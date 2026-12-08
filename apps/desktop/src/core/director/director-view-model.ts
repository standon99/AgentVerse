import type { DirectorBrain, DirectorPlanView, DirectorView } from '@agentverse/protocol';
import { describeIntent, type DirectorEvent, type DirectorStatus, type LimitKind, type UsageSnapshot } from '@agentverse/director';

/** The slice of the director the view is built from. `Director` satisfies it. */
export interface DirectorReadout {
  status(): DirectorStatus;
  settings(): { readonly cadenceMs: number | null };
  getTheme(): string;
  instructions(): readonly { readonly id: string; readonly text: string; readonly createdAt: number; readonly progress: Readonly<Record<string, number>> }[];
  usage(): UsageSnapshot;
}

const RECALL_TEXT: Partial<Record<Extract<DirectorEvent, { type: 'planRequested' }>['trigger'], string>> = {
  plan_done: 'The villagers finished the plan. Looking at what to do next.',
  plan_stalled: 'Construction has stalled. Looking at what the villagers need.',
  retry: 'Trying the instruction again.',
};

type Message = NonNullable<DirectorView['lastMessage']>;

const LIMIT_TEXT: Record<LimitKind, string> = {
  calls_per_hour: 'Hourly call limit reached',
  daily_tokens: 'Daily token budget used up',
};

/**
 * Remembers what the director last reported (the latest plan and the latest message worth
 * showing) and builds the panel's view from that plus the director's live state. Pure apart from
 * that memory, so it is tested with plain events.
 */
export class DirectorViewModel {
  private lastPlan: DirectorPlanView | null = null;
  private lastMessage: Message | null = null;

  apply(event: DirectorEvent): void {
    switch (event.type) {
      case 'planRequested': {
        const message = RECALL_TEXT[event.trigger];
        if (message) this.lastMessage = { at: event.at, text: message, tone: 'info' };
        return;
      }
      case 'planApplied':
        this.lastPlan = {
          at: event.at,
          note: event.note,
          outcomes: event.outcomes.map((o) => ({ intent: describeIntent(o.intent), status: o.status, message: o.message })),
        };
        // A plan went through, so an older error no longer describes the present.
        if (this.lastMessage?.tone === 'error') {
          this.lastMessage = null;
        }
        return;
      case 'error':
        this.lastMessage = { at: event.at, text: event.message, tone: 'error' };
        return;
      case 'limitReached':
        this.lastMessage = { at: event.at, text: event.message, tone: 'info' };
        return;
      case 'skipped':
        // "Nothing changed" happens every quiet cadence; repeating it would bury real news.
        if (event.reason !== 'nothing_changed') {
          this.lastMessage = { at: event.at, text: event.message, tone: 'info' };
        }
        return;
      case 'instructionCompleted':
        this.lastMessage = { at: event.at, text: `Done: "${event.instruction.text}"`, tone: 'info' };
        return;
      default:
        return;
    }
  }

  /** A message from the host itself, such as a brain change. */
  message(message: Message): void {
    this.lastMessage = message;
  }

  build(director: DirectorReadout, brain: DirectorBrain): DirectorView {
    const status = director.status();
    const usage = director.usage();
    return {
      state: status.state,
      playing: status.playing,
      model: status.model,
      brain,
      nextCheckAt: status.nextCheckAt,
      runningTasks: status.runningTasks,
      buildingPlacements: status.buildingPlacements,
      limit: status.limit ? LIMIT_TEXT[status.limit] : null,
      cadenceMs: director.settings().cadenceMs,
      theme: director.getTheme(),
      instructions: director.instructions().map((i) => ({ id: i.id, text: i.text, createdAt: i.createdAt, progress: { ...i.progress } })),
      lastPlan: this.lastPlan,
      usage: {
        calls: usage.calls,
        inputTokens: usage.usage.inputTokens,
        outputTokens: usage.usage.outputTokens,
        cacheReadTokens: usage.usage.cacheReadTokens,
        cacheWriteTokens: usage.usage.cacheWriteTokens,
        estimatedCostUsd: usage.estimatedCostUsd,
        tokensToday: usage.today.tokens,
        pricesChecked: usage.pricesChecked,
      },
      lastMessage: this.lastMessage,
    };
  }
}
