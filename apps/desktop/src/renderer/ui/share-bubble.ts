import type { ScreenPoint } from '../input/pointer-source.js';
import { button, el } from './dom.js';
import type { ShareChoice, ShareDirection } from './share-choices.js';

/** Kept clear between the bubble and the window edge. */
const EDGE_MARGIN = 8;
/** Space between the bubble and the point it hangs from, for the villagers' heads. */
const ANCHOR_GAP = 8;

/**
 * The small "Share context" question that opens between two villagers after one is put down
 * beside the other: three ways to share and a cancel. It captures nothing outside itself: no
 * overlay, no focus trap. Escape (the village's dismiss command) or a press anywhere else closes it.
 */
export class ShareBubble {
  private readonly element: HTMLDivElement;
  private readonly choices: HTMLDivElement;
  private shown = false;
  private left = Number.NaN;
  private top = Number.NaN;
  private readonly onPressElsewhere = (event: Event): void => {
    if (!(event.target instanceof Node) || !this.element.contains(event.target)) this.close();
  };

  constructor(private readonly layer: HTMLElement) {
    const cancel = button('×', () => this.close(), 'pixel-close share-close');
    cancel.setAttribute('aria-label', 'Cancel');
    cancel.title = 'Cancel (Esc)';
    this.choices = el('div', { className: 'share-choices' });
    this.element = el(
      'div',
      { className: 'share-bubble', attrs: { role: 'dialog', 'aria-label': 'Share context' } },
      el('div', { className: 'share-header' }, el('span', { className: 'share-title', text: 'Share context' }), cancel),
      this.choices,
    );
    this.element.hidden = true;
    layer.append(this.element);
  }

  get isOpen(): boolean {
    return this.shown;
  }

  /** Opens the bubble hanging above `anchor`; `choose` runs for an enabled button, after the bubble has closed. */
  open(anchor: ScreenPoint, choices: readonly ShareChoice[], choose: (direction: ShareDirection) => void): void {
    this.choices.replaceChildren(
      ...choices.map((choice) => {
        const control = button(
          choice.label,
          () => {
            if (!choice.enabled) return;
            this.close();
            choose(choice.direction);
          },
          'button small',
        );
        if (!choice.enabled) {
          control.disabled = true;
          control.title = choice.reason ?? '';
        }
        const row = el('div', { className: 'share-choice' }, control);
        if (!choice.enabled && choice.reason) {
          row.append(el('p', { className: 'muted small share-choice-reason', text: choice.reason }));
        }
        return row;
      }),
    );
    this.element.hidden = false;
    this.shown = true;
    this.left = Number.NaN;
    this.top = Number.NaN;
    this.place(anchor);
    // Capturing, so a press that something else handles (the map, a panel) still closes this first.
    document.addEventListener('pointerdown', this.onPressElsewhere, true);
    (this.choices.querySelector('button:not(:disabled)') as HTMLButtonElement | null)?.focus();
  }

  /** Moves the bubble to hang above the point, kept inside the window. Called every frame while it is open. */
  place(anchor: ScreenPoint): void {
    if (!this.shown) return;
    const width = this.element.offsetWidth;
    const height = this.element.offsetHeight;
    const left = Math.round(Math.max(EDGE_MARGIN, Math.min(this.layer.clientWidth - width - EDGE_MARGIN, anchor.x - width / 2)));
    const top = Math.round(Math.max(EDGE_MARGIN, Math.min(this.layer.clientHeight - height - EDGE_MARGIN, anchor.y - height - ANCHOR_GAP)));
    if (left !== this.left) this.element.style.left = `${(this.left = left)}px`;
    if (top !== this.top) this.element.style.top = `${(this.top = top)}px`;
  }

  close(): void {
    if (!this.shown) return;
    this.shown = false;
    this.element.hidden = true;
    document.removeEventListener('pointerdown', this.onPressElsewhere, true);
  }
}
