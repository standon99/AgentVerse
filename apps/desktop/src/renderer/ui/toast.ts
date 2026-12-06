import { el } from './dom.js';

/** How long a notice stays, by tone: refusals are read more carefully than confirmations. */
const SHOW_MS = { info: 3500, refusal: 6000 } as const;
/** At most this many notices are stacked; older ones make room. */
const MAX_SHOWN = 3;

/**
 * Small notices at the bottom of the village: what a villager will do after a world command,
 * or why the world refused it. They do not take focus and disappear on their own.
 */
export class Toasts {
  private readonly element: HTMLDivElement;

  constructor(layer: HTMLElement) {
    this.element = el('div', { className: 'toasts', attrs: { role: 'status', 'aria-live': 'polite' } });
    layer.append(this.element);
  }

  show(text: string, tone: 'info' | 'refusal'): void {
    const toast = el('div', { className: `toast ${tone}`, text });
    this.element.append(toast);
    while (this.element.childElementCount > MAX_SHOWN) {
      this.element.firstElementChild?.remove();
    }
    setTimeout(() => toast.remove(), SHOW_MS[tone]);
  }
}
