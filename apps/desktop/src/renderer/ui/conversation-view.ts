import type { JournalEntry, PermissionRequest, VillagerId, VillagerView } from '@agentverse/protocol';
import type { VillageState } from '../game/village-state.js';
import { chatMessages, isAtEnd, type ChatMessage } from './conversation-model.js';
import type { MatchRange } from './search-model.js';
import { button, el, formatClock, formatTime, markMatch, truncate } from './dom.js';

/** Everything a conversation shows, read from VillageState by its owner. */
export interface ConversationContent {
  readonly villagerId: VillagerId;
  readonly journal: readonly JournalEntry[];
  /** The reply being written right now. */
  readonly streaming: string;
  /** The transient "what I'm doing" line; shown only while a turn runs and nothing is streaming. */
  readonly working: string | undefined;
  readonly pending: PermissionRequest | undefined;
}

export interface ConversationOptions {
  /** 'bubble' is compact; 'chat' adds timestamps; 'preview' is read-only history. */
  readonly variant: 'bubble' | 'chat' | 'preview';
  /** Show only the newest this many messages. */
  readonly maxMessages?: number;
  readonly emptyText: string;
  allow?(): void;
  deny?(): void;
}

const DETAIL_PREVIEW_LENGTH = 600;

/** Reads a villager's conversation from state, applying the "status only while working" rule. */
export function conversationContent(state: VillageState, view: VillagerView): ConversationContent {
  const speech = state.speechOf(view.profile.id);
  return {
    villagerId: view.profile.id,
    journal: view.journal,
    streaming: speech.streaming,
    working: view.activity === 'working' ? (speech.status ?? 'Working…') : undefined,
    pending: view.activity === 'waiting-approval' ? view.pendingPermission : undefined,
  };
}

/**
 * A scrolling conversation: messages, the reply being streamed, a single transient working line,
 * and an inline approval request. It follows the newest message unless the user has scrolled up,
 * in which case a "jump to latest" control appears instead of yanking them down.
 *
 * Journals are append-only, so new entries are appended rather than the list rebuilt; that keeps
 * the user's scroll position and text selection intact while a reply streams in.
 */
export class ConversationView {
  readonly element: HTMLDivElement;
  private readonly scroller: HTMLDivElement;
  private readonly list: HTMLOListElement;
  private readonly empty: HTMLParagraphElement;
  private readonly streaming: HTMLLIElement;
  private readonly streamingText: HTMLDivElement;
  private readonly working: HTMLParagraphElement;
  private readonly workingText: HTMLSpanElement;
  private readonly approval: HTMLDivElement;
  private readonly jump: HTMLButtonElement;
  private villagerId: VillagerId | undefined;
  private renderedEntries = 0;
  private markedMessage: HTMLElement | undefined;
  private approvalId: string | undefined;
  /** Whether new content should scroll into view: true until the user scrolls away from the end. */
  private following = true;
  /** The scroller's height when last measured, to tell scrolling from a change of size. */
  private roomSeen = 0;

  constructor(private readonly options: ConversationOptions) {
    this.list = el('ol', { className: 'conversation-list' });
    this.empty = el('p', { className: 'conversation-empty', text: options.emptyText });
    this.streamingText = el('div', { className: 'msg-text' });
    this.streaming = el('li', { className: 'msg msg-villager msg-streaming', attrs: { 'aria-live': 'polite' } }, this.streamingText);
    this.workingText = el('span');
    this.working = el('p', { className: 'conversation-working', attrs: { role: 'status' } }, el('span', { className: 'working-dots', attrs: { 'aria-hidden': 'true' } }), this.workingText);
    this.approval = el('div', { className: 'conversation-approval' });
    const live = el('ol', { className: 'conversation-list conversation-live' }, this.streaming);
    this.scroller = el('div', { className: 'conversation-scroll', attrs: { tabindex: '0' } }, this.empty, this.list, live, this.working, this.approval);
    this.jump = button('Jump to latest ↓', () => this.scrollToLatest(), 'conversation-jump');
    this.element = el('div', { // The double hyphen keeps the variant class from colliding with a container's own class
      // (the bubble's root is `.conversation-bubble`, which positions itself absolutely).
      className: `conversation conversation--${options.variant}` }, this.scroller, this.jump);
    this.streaming.hidden = true;
    this.working.hidden = true;
    this.approval.hidden = true;
    this.jump.hidden = true;

    this.scroller.addEventListener('scroll', () => {
      // A change of size scrolls too. That is not the user leaving the end; the observer deals with it.
      if (this.scroller.clientHeight !== this.roomSeen) return;
      this.following = isAtEnd(this.scroller);
      this.jump.hidden = this.following;
    });
    // Less room (an on-screen keyboard, a smaller window) must not hide the message being read.
    new ResizeObserver(() => {
      this.roomSeen = this.scroller.clientHeight;
      if (this.following) this.scrollToLatest();
    }).observe(this.scroller);
  }

  update(content: ConversationContent): void {
    if (content.villagerId !== this.villagerId || content.journal.length < this.renderedEntries) {
      this.reset(content.villagerId);
    }
    this.appendEntries(content.journal);
    this.empty.hidden = this.list.childElementCount > 0 || content.streaming.length > 0 || content.pending !== undefined;

    const live = this.options.variant !== 'preview';
    this.streaming.hidden = !live || content.streaming.length === 0;
    this.streamingText.textContent = content.streaming;

    const showWorking = live && content.working !== undefined && content.streaming.length === 0 && content.pending === undefined;
    this.working.hidden = !showWorking;
    this.workingText.textContent = content.working ?? '';

    this.updateApproval(live ? content.pending : undefined);

    if (this.following) {
      this.scrollToLatest();
    } else {
      this.jump.hidden = false;
    }
  }

  /** How much taller the history is than its visible part: what a taller view would reveal. */
  get overflowHeight(): number {
    return Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
  }

  /** Scrolls to the newest message and resumes following. Call after the view becomes visible. */
  scrollToLatest(): void {
    this.scroller.scrollTop = this.scroller.scrollHeight;
    this.following = true;
    this.jump.hidden = true;
  }

  revealMatch(messageId: string, range: MatchRange): void {
    this.clearMatch();
    const message = this.list.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"] .msg-text`);
    if (!message) return;
    markMatch(message, message.textContent ?? '', range);
    this.markedMessage = message;
    const target = message.querySelector('mark') ?? message;
    this.scroller.scrollTop += target.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top - this.scroller.clientHeight / 3;
    this.following = isAtEnd(this.scroller);
    this.jump.hidden = this.following;
  }

  clearMatch(): void {
    if (!this.markedMessage) return;
    this.markedMessage.textContent = this.markedMessage.textContent;
    this.markedMessage = undefined;
  }

  private reset(villagerId: VillagerId): void {
    this.villagerId = villagerId;
    this.markedMessage = undefined;
    this.list.replaceChildren();
    this.renderedEntries = 0;
    this.approvalId = undefined;
    this.following = true;
  }

  private appendEntries(journal: readonly JournalEntry[]): void {
    const fresh = journal.slice(this.renderedEntries);
    this.renderedEntries = journal.length;
    for (const message of chatMessages(fresh)) {
      this.list.append(this.renderMessage(message));
    }
    const max = this.options.maxMessages;
    while (max !== undefined && this.list.childElementCount > max) {
      this.list.firstElementChild?.remove();
    }
  }

  private renderMessage(message: ChatMessage): HTMLLIElement {
    const classes = `msg msg-${message.author}${message.tone === 'error' ? ' msg-error' : ''}`;
    const item = el('li', { className: classes }, el('div', { className: 'msg-text', text: message.text }));
    if (this.options.variant === 'chat') item.dataset.messageId = message.id;
    if (this.options.variant === 'chat' && message.author !== 'note') {
      item.append(el('time', { className: 'msg-time', text: formatClock(message.at), attrs: { datetime: message.at, title: formatTime(message.at) } }));
    }
    return item;
  }

  /** Rebuilt only when the request changes, so hover and focus on its buttons survive updates. */
  private updateApproval(request: PermissionRequest | undefined): void {
    if (request?.id === this.approvalId) {
      return;
    }
    this.approvalId = request?.id;
    this.approval.hidden = request === undefined;
    if (!request) {
      this.approval.replaceChildren();
      return;
    }
    const { allow, deny } = this.options;
    this.approval.replaceChildren(
      el('div', { className: 'approval-title', text: 'May I?' }),
      el('div', { className: 'approval-summary', text: request.summary }),
      ...(request.detail ? [el('pre', { className: 'approval-detail', text: truncate(request.detail, DETAIL_PREVIEW_LENGTH, false) })] : []),
      el(
        'div',
        { className: 'approval-actions' },
        allow ? button('Allow', allow, 'button primary') : undefined,
        deny ? button('Deny', deny, 'button danger') : undefined,
      ),
    );
  }
}
