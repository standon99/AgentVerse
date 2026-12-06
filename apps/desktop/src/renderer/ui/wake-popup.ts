import type { VillagerView } from '@agent-village/protocol';
import { ConversationView } from './conversation-view.js';
import { button, el, formatTime } from './dom.js';

export interface WakePopupActions {
  wake(): void;
  openChat(): void;
  cancel(): void;
}

/**
 * Draws a villager's portrait into a fresh canvas. Supplied by the composition root from the
 * scene's art, so the pop-up does not depend on how villagers are drawn.
 */
export type PortraitPainter = (view: VillagerView) => HTMLCanvasElement;

/** Enough to recall what the villager was doing; the chat window has the rest. */
const RECENT_MESSAGES = 8;

/**
 * Shown when a dormant villager is clicked: who it is, when it was last active and its recent
 * conversation, so the user can decide whether to wake it. Waking itself spends nothing.
 */
export class WakePopup {
  private readonly backdrop: HTMLDivElement;
  private readonly dialog: HTMLDivElement;
  private readonly recent: ConversationView;

  constructor(
    layer: HTMLElement,
    private readonly portrait: PortraitPainter,
  ) {
    this.dialog = el('div', { className: 'popup', attrs: { role: 'dialog', 'aria-modal': 'true' } });
    this.backdrop = el('div', { className: 'popup-backdrop' }, this.dialog);
    this.backdrop.hidden = true;
    this.recent = new ConversationView({ variant: 'preview', maxMessages: RECENT_MESSAGES, emptyText: 'Nothing said yet.' });
    layer.append(this.backdrop);
  }

  get isOpen(): boolean {
    return !this.backdrop.hidden;
  }

  open(view: VillagerView, isOld: boolean, actions: WakePopupActions): void {
    const wake = button('Wake', () => actions.wake(), 'button primary');
    const picture = this.portrait(view);
    picture.setAttribute('aria-hidden', 'true');
    this.recent.update({ villagerId: view.profile.id, journal: view.journal, streaming: '', working: undefined, pending: undefined });
    this.dialog.replaceChildren(
      el(
        'div',
        { className: 'popup-head' },
        el('div', { className: 'portrait-slot' }, picture),
        el('div', {}, el('h2', { text: view.profile.name }), el('p', { className: 'muted', text: `Asleep. Last active ${formatTime(view.profile.lastActiveAt)}.` })),
      ),
      ...(isOld ? [el('p', { className: 'notice', text: 'This villager has not been used for a long time.' })] : []),
      el('p', { className: 'label', text: 'Recent conversation' }),
      this.recent.element,
      el('p', { className: 'muted small', text: 'Waking costs nothing. Its memory of earlier work is kept and used on the next prompt.' }),
      el('div', { className: 'popup-actions' }, button('Cancel', () => actions.cancel()), button('Open chat', () => actions.openChat()), wake),
    );
    this.backdrop.hidden = false;
    this.recent.scrollToLatest();
    wake.focus();
  }

  close(): void {
    this.backdrop.hidden = true;
  }
}
