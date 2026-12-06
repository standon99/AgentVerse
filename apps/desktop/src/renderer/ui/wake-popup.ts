import type { VillagerView } from '@agent-village/protocol';
import { button, el, formatTime, truncate } from './dom.js';

export interface WakePopupActions {
  wake(): void;
  cancel(): void;
}

/**
 * Shown when a dormant villager is clicked: who it is, when it was last active and what it last
 * said, so the user can decide whether to wake it. Waking itself spends nothing.
 */
export class WakePopup {
  private readonly backdrop: HTMLDivElement;
  private readonly dialog: HTMLDivElement;

  constructor(layer: HTMLElement) {
    this.dialog = el('div', { className: 'popup', attrs: { role: 'dialog', 'aria-modal': 'true' } });
    this.backdrop = el('div', { className: 'popup-backdrop' }, this.dialog);
    this.backdrop.hidden = true;
    layer.append(this.backdrop);
  }

  get isOpen(): boolean {
    return !this.backdrop.hidden;
  }

  open(view: VillagerView, isOld: boolean, actions: WakePopupActions): void {
    const lastLine = [...view.journal].reverse().find((entry) => entry.role === 'assistant');
    const wake = button('Wake', () => actions.wake(), 'button primary');
    this.dialog.replaceChildren(
      el('h2', { text: view.profile.name }),
      el('p', { className: 'muted', text: `Asleep. Last active ${formatTime(view.profile.lastActiveAt)}.` }),
      ...(isOld ? [el('p', { className: 'notice', text: 'This villager has not been used for a long time.' })] : []),
      el('p', { className: 'label', text: 'Last said' }),
      el('blockquote', { text: lastLine ? truncate(lastLine.text, 400) : 'Nothing yet.' }),
      el('p', { className: 'muted small', text: 'Waking costs nothing. Its memory of earlier work is kept and used on the next prompt.' }),
      el('div', { className: 'popup-actions' }, button('Cancel', () => actions.cancel()), wake),
    );
    this.backdrop.hidden = false;
    wake.focus();
  }

  close(): void {
    this.backdrop.hidden = true;
  }
}
