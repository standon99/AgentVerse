import {
  SUBAGENT_ACTIVITY_LINES,
  type AgentEvent,
  type ChatTitle,
  type JournalEntry,
  type PermissionDecision,
  type SharedContextNote,
  type SubagentView,
  type VillagerActivity,
  type VillagerPatch,
  type VillagerProfile,
  type VillagerView,
} from '@agentverse/protocol';
import { automaticChatTitle } from './chat-title.js';
import { contextFromField, withNote } from './pending-context.js';

/** Things the user did that change a villager, as opposed to things its agent reported. */
export type VillagerUserAction =
  | { readonly type: 'prompt-sent'; readonly text: string }
  | { readonly type: 'wake' }
  | { readonly type: 'result-seen' }
  | { readonly type: 'profile-patched'; readonly patch: VillagerPatch }
  /** A line from the app itself, for example why a prompt could not be sent. */
  | { readonly type: 'system-note'; readonly text: string }
  /** Another villager's briefing note arrived; `line` is the quiet journal line saying so. */
  | { readonly type: 'context-received'; readonly note: SharedContextNote; readonly line: string }
  /** The next prompt carried the pending notes; `line` is the quiet journal line saying so. */
  | { readonly type: 'context-used'; readonly line: string }
  /** The user threw the pending notes away. */
  | { readonly type: 'context-discarded' };

export type VillagerInput =
  | { readonly source: 'agent'; readonly event: AgentEvent }
  | { readonly source: 'user'; readonly action: VillagerUserAction };

/**
 * Everything the reducer needs from the outside world, passed in so the reducer stays a pure
 * function of its arguments and tests can pin time and ids.
 */
export interface ReducerContext {
  /** ISO 8601 time of this input. */
  readonly now: string;
  newEntryId(): string;
}

export interface Reduction {
  readonly view: VillagerView;
  /** Journal entries added by this input, in order. The caller appends them to storage. */
  readonly appended: readonly JournalEntry[];
  /** True when the profile changed and should be saved. */
  readonly profileChanged: boolean;
}

/**
 * Pure state transition for one villager. Returns the same view object when nothing changed,
 * so callers can skip pushing a snapshot (streaming text deltas are the common case).
 */
export function villagerReducer(view: VillagerView, input: VillagerInput, context: ReducerContext): Reduction {
  const next = new ReductionBuilder(view, context);
  if (input.source === 'agent') {
    applyAgentEvent(next, input.event);
  } else {
    applyUserAction(next, input.action);
  }
  return next.build();
}

/** Collects the changes of one reduction without mutating the input view. */
class ReductionBuilder {
  private activity: VillagerActivity;
  private profile: VillagerProfile;
  private pendingPermission: VillagerView['pendingPermission'];
  private pendingChanged = false;
  private subagents: readonly SubagentView[];
  private subagentsChanged = false;
  private readonly entries: JournalEntry[] = [];
  private profileChanged = false;
  private activityChanged = false;

  constructor(
    private readonly original: VillagerView,
    private readonly context: ReducerContext,
  ) {
    this.activity = original.activity;
    this.profile = original.profile;
    this.pendingPermission = original.pendingPermission;
    this.subagents = original.subagents ?? [];
  }

  /** ISO 8601 time of this input. */
  get now(): string {
    return this.context.now;
  }

  get currentSubagents(): readonly SubagentView[] {
    return this.subagents;
  }

  /** Subagents are view state only: changing them never touches the journal or the profile. */
  setSubagents(subagents: readonly SubagentView[]): void {
    if (subagents === this.subagents || (subagents.length === 0 && this.subagents.length === 0)) {
      return;
    }
    this.subagents = subagents;
    this.subagentsChanged = true;
  }

  get currentActivity(): VillagerActivity {
    return this.activity;
  }

  get currentProfile(): VillagerProfile {
    return this.profile;
  }

  get pending(): VillagerView['pendingPermission'] {
    return this.pendingPermission;
  }

  setActivity(activity: VillagerActivity): void {
    if (activity !== this.activity) {
      this.activity = activity;
      this.activityChanged = true;
    }
  }

  setPending(request: VillagerView['pendingPermission']): void {
    if (request !== this.pendingPermission) {
      this.pendingPermission = request;
      this.pendingChanged = true;
    }
  }

  patchProfile(patch: Partial<VillagerProfile>): void {
    const keys = Object.keys(patch) as (keyof VillagerProfile)[];
    if (keys.every((key) => patch[key] === undefined || patch[key] === this.profile[key])) {
      return;
    }
    const cleaned = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    const switchingTextProvider = patch.providerId !== undefined && patch.providerId !== this.profile.providerId &&
      (patch.providerId === 'local' || this.profile.providerId === 'local' ||
        patch.providerId === 'openai' || this.profile.providerId === 'openai');
    this.profile = { ...this.profile, ...cleaned };
    if (switchingTextProvider) delete this.profile.sessionId;
    this.profileChanged = true;
  }

  touch(): void {
    this.patchProfile({ lastActiveAt: this.context.now });
  }

  /** The journal as it will be after this input. */
  get journalSoFar(): readonly JournalEntry[] {
    return this.entries.length > 0 ? [...this.original.journal, ...this.entries] : this.original.journal;
  }

  /** Sets or (undefined) clears the chat title; `patchProfile` cannot remove a key. */
  setChatTitle(title: ChatTitle | undefined): void {
    const current = this.profile.chatTitle;
    if (current?.text === title?.text && current?.source === title?.source) {
      return;
    }
    const profile: VillagerProfile = { ...this.profile };
    if (title) profile.chatTitle = title;
    else delete profile.chatTitle;
    this.profile = profile;
    this.profileChanged = true;
  }

  /** Replaces the pending context; with no notes the field is removed, so a profile without any looks like one saved before. */
  setPendingContext(notes: readonly SharedContextNote[]): void {
    const next = { ...this.profile };
    if (notes.length > 0) {
      next.pendingContext = notes;
    } else {
      delete next.pendingContext;
    }
    this.profile = next;
    this.profileChanged = true;
  }

  /** 'status' is excluded: it remains in the protocol only so journals from older versions load. */
  journal(role: Exclude<JournalEntry['role'], 'status'>, text: string): void {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return;
    }
    this.entries.push({ id: this.context.newEntryId(), at: this.context.now, role, text: trimmed });
  }

  build(): Reduction {
    const changed = this.activityChanged || this.pendingChanged || this.profileChanged || this.subagentsChanged || this.entries.length > 0;
    if (!changed) {
      return { view: this.original, appended: [], profileChanged: false };
    }
    const view: VillagerView = {
      profile: this.profile,
      activity: this.activity,
      journal: this.entries.length > 0 ? [...this.original.journal, ...this.entries] : this.original.journal,
      // Omit the key entirely when there is no request, matching the optional property.
      ...(this.pendingPermission ? { pendingPermission: this.pendingPermission } : {}),
      ...(this.subagents.length > 0 ? { subagents: this.subagents } : {}),
      ...contextFromField(this.profile),
    };
    return { view, appended: this.entries, profileChanged: this.profileChanged };
  }
}

function applyAgentEvent(next: ReductionBuilder, event: AgentEvent): void {
  switch (event.type) {
    case 'turn-started':
      next.setActivity('working');
      next.setPending(undefined);
      next.setSubagents([]);
      next.touch();
      return;
    case 'subagent-started': {
      if (next.currentSubagents.some((s) => s.id === event.subagentId)) return;
      const started: SubagentView = {
        id: event.subagentId,
        title: event.title,
        ...(event.subagentType !== undefined ? { subagentType: event.subagentType } : {}),
        startedAt: next.now,
        activity: [],
      };
      next.setSubagents([...next.currentSubagents, started]);
      return;
    }
    case 'subagent-activity':
      if (!next.currentSubagents.some((s) => s.id === event.subagentId)) return;
      next.setSubagents(
        next.currentSubagents.map((s) =>
          s.id === event.subagentId ? { ...s, activity: [...s.activity, event.text].slice(-SUBAGENT_ACTIVITY_LINES) } : s,
        ),
      );
      return;
    case 'subagent-finished':
      if (!next.currentSubagents.some((s) => s.id === event.subagentId)) return;
      next.setSubagents(next.currentSubagents.filter((s) => s.id !== event.subagentId));
      return;
    case 'status':
      // Status lines are transient: the view shows the latest one while the turn runs. Storing
      // them flooded the journal with dozens of lines per turn and buried the conversation.
      return;
    case 'text-delta':
      // Deltas are streamed to the view as raw events; the journal waits for the full message.
      return;
    case 'message':
      next.journal('assistant', event.text);
      next.touch();
      return;
    case 'permission-request':
      next.setPending(event.request);
      next.setActivity('waiting-approval');
      // Not journalled: the view shows the open request inline, and the outcome line written on
      // resolution names the same action, so a request line would only repeat it.
      return;
    case 'permission-resolved': {
      const pending = next.pending;
      if (pending && pending.id === event.requestId) {
        next.setPending(undefined);
        if (next.currentActivity === 'waiting-approval') {
          next.setActivity('working');
        }
        next.journal('system', describeDecision(event.decision, event.automatic, pending.summary));
      } else if (event.automatic && event.decision.behavior === 'deny') {
        // Silent automatic allows are routine; an automatic refusal is worth recording.
        next.journal('system', describeDecision(event.decision, true, undefined));
      }
      return;
    }
    case 'session':
      next.patchProfile({ sessionId: event.sessionId });
      return;
    case 'turn-finished':
      next.setPending(undefined);
      // Every helper ends with its turn, even if the provider never said so.
      next.setSubagents([]);
      next.touch();
      if (event.result.status === 'interrupted') {
        next.setActivity('idle');
        next.journal('system', 'Interrupted.');
      } else {
        // A failed turn also comes to the user, so the failure is noticed rather than missed.
        next.setActivity('has-result');
        if (event.result.status === 'failed') {
          next.journal('system', `The turn failed${event.result.errorMessage ? `: ${event.result.errorMessage}` : '.'}`);
        }
      }
      return;
    case 'error':
      next.journal('system', `Error (${event.code}): ${event.message}`);
      return;
  }
}

function applyUserAction(next: ReductionBuilder, action: VillagerUserAction): void {
  switch (action.type) {
    case 'prompt-sent':
      next.journal('user', action.text);
      // Sending a new prompt is also an acknowledgement of any unseen result.
      if (next.currentActivity === 'has-result' || next.currentActivity === 'dormant') {
        next.setActivity('idle');
      }
      next.touch();
      // Only the first prompt names the conversation; a title the user typed is never replaced.
      if (!next.currentProfile.chatTitle) {
        next.setChatTitle(automaticChatTitle(next.journalSoFar));
      }
      return;
    case 'wake':
      if (next.currentActivity === 'dormant') {
        next.setActivity('idle');
      }
      return;
    case 'result-seen':
      if (next.currentActivity === 'has-result') {
        next.setActivity('idle');
      }
      return;
    case 'profile-patched': {
      const { chatTitle, ...rest } = action.patch;
      next.patchProfile(rest);
      if (chatTitle !== undefined) {
        // Empty text hands the title back to the first prompt.
        next.setChatTitle(chatTitle.length > 0 ? { text: chatTitle, source: 'manual' } : automaticChatTitle(next.journalSoFar));
      }
      return;
    }
    case 'system-note':
      next.journal('system', action.text);
      return;
    case 'context-received':
      next.setPendingContext(withNote(next.currentProfile.pendingContext ?? [], action.note));
      next.journal('system', action.line);
      return;
    case 'context-used':
      next.setPendingContext([]);
      next.journal('system', action.line);
      return;
    case 'context-discarded':
      if ((next.currentProfile.pendingContext ?? []).length > 0) {
        next.setPendingContext([]);
      }
      return;
  }
}

function describeDecision(decision: PermissionDecision, automatic: boolean, summary: string | undefined): string {
  const what = summary ? `: ${summary}` : '';
  if (decision.behavior === 'allow') {
    return `${automatic ? 'Allowed automatically' : 'Allowed'}${what}`;
  }
  const reason = decision.message ? ` (${decision.message})` : '';
  return `${automatic ? 'Denied automatically' : 'Denied'}${what}${reason}`;
}
