import { namesPhrase, type VillagerActivity, type VillagerId, type VillagerView } from '@agentverse/protocol';
import type { VillageState } from '../game/village-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { ScreenPoint } from '../input/pointer-source.js';
import { usingTouch } from '../input/input-kind.js';
import type { TextEntry } from '../input/text-entry.js';
import { placeBubble, type Size } from './bubble-placement.js';
import { ConversationView, conversationContent } from './conversation-view.js';
import { button, el } from './dom.js';

/** Kept clear between the bubble and the window edge: room for the frame's outline and shadow. */
const EDGE_MARGIN = 12;
/** Room between the bubble body and the villager for the pixel tail (three rows of 2 px, plus air). */
const TAIL_GAP = 10;
/** The tallest the bubble grows; matches the CSS max-height. Longer history scrolls inside it. */
const MAX_HEIGHT = 300;
/** How much of the height it may take when it stands at the bottom, so its villager stays in view above. */
const DOCKED_SHARE = 0.6;
/** Enough for the last few exchanges; older ones are in the chat window. */
const MAX_MESSAGES = 60;

const STATE_TEXT: Record<VillagerActivity, string> = {
  dormant: 'asleep',
  idle: 'ready',
  working: 'working',
  'waiting-approval': 'needs your OK',
  'has-result': 'done',
};

/**
 * The compact conversation over a villager, opened by a single click: recent messages, the reply
 * streaming in, an inline approval, and a one-line prompt. It stays open after sending, follows
 * the villager, and always fits inside the window. Only one is open at a time. For fingers it
 * stands still at the bottom instead: a field that walks off with its villager is hard to tap.
 */
export class ConversationBubble {
  readonly element: HTMLDivElement;
  private readonly name: HTMLSpanElement;
  private readonly stateLabel: HTMLSpanElement;
  private readonly conversation: ConversationView;
  private readonly composer: HTMLDivElement;
  private readonly stop: HTMLButtonElement;
  private readonly tail: HTMLDivElement;
  private readonly context: HTMLDivElement;
  private readonly contextText: HTMLSpanElement;
  private villagerId: VillagerId | undefined;

  constructor(
    layer: HTMLElement,
    private readonly state: VillageState,
    private readonly commands: CommandRegistry<VillageCommands>,
    private readonly textEntry: TextEntry,
  ) {
    this.name = el('span', { className: 'cb-name' });
    this.stateLabel = el('span', { className: 'cb-state' });
    const close = button('×', () => this.close(), 'pixel-close cb-close');
    close.setAttribute('aria-label', 'Close');
    close.title = 'Close (Esc)';
    const header = el(
      'div',
      { className: 'cb-header' },
      this.name,
      this.stateLabel,
      button('Open chat', () => this.onVillager('villager.openChat'), 'link cb-open-chat'),
      close,
    );

    this.conversation = new ConversationView({
      variant: 'bubble',
      maxMessages: MAX_MESSAGES,
      emptyText: 'No messages yet. Say hello.',
      allow: () => this.onVillager('villager.allow'),
      deny: () => this.onVillager('villager.deny'),
    });
    this.stop = button('Stop', () => this.onVillager('villager.interrupt'), 'button danger small');
    this.stop.title = 'Interrupt the current task';
    this.composer = el('div', { className: 'cb-composer' });
    const footer = el('div', { className: 'cb-footer' }, this.composer, this.stop);
    // Shows only while shared context is waiting for the next prompt; the "x" throws it away.
    this.contextText = el('span', { className: 'cb-context-text' });
    const discard = button('×', () => this.onVillager('villager.discardContext'), 'cb-context-discard');
    discard.setAttribute('aria-label', 'Discard shared context');
    discard.title = 'Discard shared context';
    this.context = el('div', { className: 'cb-context' }, this.contextText, discard);
    this.context.hidden = true;
    const hint = el('div', { className: 'cb-hint' },
      el('span', { className: 'for-keys', text: 'Enter to send · Esc to close · double-click a villager for the full chat' }),
      el('span', { className: 'for-touch', text: 'Double-tap a villager for the full chat' }));
    this.tail = el('div', { className: 'cb-tail', attrs: { 'aria-hidden': 'true' } });
    this.element = el(
      'div',
      { className: 'conversation-bubble', attrs: { role: 'dialog', 'aria-label': 'Conversation' } },
      header,
      this.conversation.element,
      this.context,
      footer,
      hint,
      this.tail,
    );
    this.element.hidden = true;
    layer.append(this.element);
    state.subscribe(() => this.update());
  }

  /** The villager whose conversation is open, if any. */
  get openFor(): VillagerId | undefined {
    return this.villagerId;
  }

  open(villagerId: VillagerId): void {
    if (this.villagerId === villagerId) {
      this.textEntry.focus();
      return;
    }
    const view = this.state.villager(villagerId);
    if (!view) {
      return;
    }
    this.close();
    this.villagerId = villagerId;
    // Invisible but laid out until the first `place`, so it never flashes at a stale position.
    this.element.classList.add('unplaced');
    this.element.hidden = false;
    this.textEntry.open({
      host: this.composer,
      placeholder: `Ask ${view.profile.name}…`,
      submit: (text) => {
        if (this.commands.execute('villager.send', { villagerId, text })) {
          // Sending is a clear sign the user wants to see the answer, even if they had scrolled up.
          this.conversation.scrollToLatest();
        }
      },
      cancel: () => this.close(),
    });
    this.update();
    this.conversation.scrollToLatest();
  }

  close(): void {
    if (this.villagerId === undefined) {
      return;
    }
    this.villagerId = undefined;
    this.textEntry.close();
    this.element.hidden = true;
  }

  /**
   * Positions the bubble for this frame.
   * @param above the point just above the villager's head; @param below just below its feet.
   * @param viewport the area it may use: the window less any open side panel.
   */
  place(above: ScreenPoint, below: ScreenPoint, viewport: Size): void {
    if (this.villagerId === undefined) {
      return;
    }
    const docked = usingTouch();
    this.element.classList.toggle('docked', docked);
    if (docked) {
      // The styles hold it at the bottom, clear of the home indicator; only sideways is decided here.
      this.element.style.maxHeight = `${Math.min(MAX_HEIGHT, Math.round(viewport.height * DOCKED_SHARE))}px`;
      this.element.style.left = `${Math.round((viewport.width - this.element.offsetWidth) / 2)}px`;
      this.element.style.top = '';
      this.element.classList.remove('unplaced', 'below');
      return;
    }
    // The height the bubble wants, independent of any max-height set on an earlier frame, so the
    // choice of side does not flip-flop as the bubble shrinks and grows.
    const natural = Math.min(MAX_HEIGHT, this.element.offsetHeight + this.conversation.overflowHeight);
    const placement = placeBubble({
      above,
      below,
      bubble: { width: this.element.offsetWidth, height: natural },
      viewport,
      margin: EDGE_MARGIN,
      tailGap: TAIL_GAP,
    });
    this.element.style.maxHeight = `${Math.min(MAX_HEIGHT, placement.maxHeight)}px`;
    this.element.style.left = `${placement.left}px`;
    this.element.style.top = `${placement.top}px`;
    this.element.classList.toggle('below', placement.side === 'below');
    this.tail.style.left = `${placement.tailX}px`;
    if (this.element.classList.contains('unplaced')) {
      this.element.classList.remove('unplaced');
      // An invisible field cannot take the cursor, so `open` could not give it; now it can.
      this.textEntry.focus();
    }
  }

  /** How many pixels at the bottom of a viewport the bubble hides when it stands there. */
  coveredHeight(viewportHeight: number): number {
    if (this.villagerId === undefined || !this.element.classList.contains('docked')) return 0;
    return Math.max(0, Math.ceil(viewportHeight - this.element.getBoundingClientRect().top));
  }

  private update(): void {
    const id = this.villagerId;
    if (id === undefined) {
      return;
    }
    const view = this.state.villager(id);
    if (!view || view.activity === 'dormant') {
      this.close();
      return;
    }
    this.name.textContent = view.profile.name;
    this.stateLabel.textContent = STATE_TEXT[view.activity];
    this.stateLabel.dataset['activity'] = view.activity;
    this.conversation.update(conversationContent(this.state, view));
    const busy = view.activity === 'working' || view.activity === 'waiting-approval';
    this.stop.hidden = !busy;
    this.context.hidden = view.contextFrom === undefined;
    this.contextText.textContent = view.contextFrom ? contextChipText(view.contextFrom) : '';
    this.textEntry.setBlocked(blockedHint(view));
  }

  private onVillager(command: 'villager.openChat' | 'villager.allow' | 'villager.deny' | 'villager.interrupt' | 'villager.discardContext'): void {
    if (this.villagerId !== undefined) {
      this.commands.execute(command, { villagerId: this.villagerId });
    }
  }
}

/** "Has context from Mia", "Has context from Mia and Otto". */
export function contextChipText(names: readonly string[]): string {
  return `Has context from ${namesPhrase(names)}`;
}

function blockedHint(view: VillagerView): string | undefined {
  switch (view.activity) {
    case 'working':
      return `${view.profile.name} is working… (Stop to interrupt)`;
    case 'waiting-approval':
      return `${view.profile.name} is waiting for your answer`;
    default:
      return undefined;
  }
}
