import type { ScreenPoint } from '../input/pointer-source.js';
import { button, el } from './dom.js';

export interface ConfirmChoice {
  readonly label: string;
  readonly kind: 'danger' | 'plain';
  run(): void;
}

/** Kept clear between the card and the window edge. */
const EDGE_MARGIN = 8;

/**
 * A small question next to what it is about, answered with a click: "Remove the hut?". Closed by
 * any answer, by Escape (the editor's command does that), or when something else needs the screen.
 */
export class InlineConfirm {
  private readonly element: HTMLDivElement;
  private readonly text: HTMLParagraphElement;
  private readonly choices: HTMLDivElement;

  constructor(private readonly layer: HTMLElement) {
    this.text = el('p', { className: 'inline-confirm-text' });
    this.choices = el('div', { className: 'inline-confirm-choices' });
    this.element = el('div', { className: 'inline-confirm', attrs: { role: 'alertdialog', 'aria-label': 'Confirm' } }, this.text, this.choices);
    this.element.hidden = true;
    layer.append(this.element);
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(at: ScreenPoint, question: string, choices: readonly ConfirmChoice[]): void {
    this.text.textContent = question;
    this.choices.replaceChildren(
      ...choices.map((choice) =>
        button(
          choice.label,
          () => {
            this.close();
            choice.run();
          },
          choice.kind === 'danger' ? 'button small danger' : 'button small',
        ),
      ),
    );
    this.element.hidden = false;
    // Placed after it has a size, so it can be kept inside the window.
    const width = this.element.offsetWidth;
    const height = this.element.offsetHeight;
    const x = Math.max(EDGE_MARGIN, Math.min(this.layer.clientWidth - width - EDGE_MARGIN, at.x - width / 2));
    const y = Math.max(EDGE_MARGIN, Math.min(this.layer.clientHeight - height - EDGE_MARGIN, at.y - height - 12));
    this.element.style.left = `${Math.round(x)}px`;
    this.element.style.top = `${Math.round(y)}px`;
    // The safe answer has the focus, so a stray Enter keeps what is there.
    (this.choices.lastElementChild as HTMLElement | null)?.focus();
  }

  close(): void {
    this.element.hidden = true;
  }
}
