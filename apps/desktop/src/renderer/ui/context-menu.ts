import type { ScreenPoint } from '../input/pointer-source.js';
import { el } from './dom.js';

export interface MenuItem {
  readonly label: string;
  readonly enabled: boolean;
  run(): void;
}

/** A small menu at a screen point. Items run their command and close the menu. */
export class ContextMenu {
  private readonly element: HTMLUListElement;

  constructor(layer: HTMLElement) {
    this.element = el('ul', { className: 'context-menu', attrs: { role: 'menu' } });
    this.element.hidden = true;
    layer.append(this.element);
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(at: ScreenPoint, items: readonly MenuItem[]): void {
    const entries = items.map((item) => {
      const entry = el('li', { attrs: { role: 'menuitem' } }, el('button', { text: item.label, attrs: { type: 'button' } }));
      const control = entry.firstElementChild as HTMLButtonElement;
      control.disabled = !item.enabled;
      control.addEventListener('click', () => {
        this.close();
        item.run();
      });
      return entry;
    });
    this.element.replaceChildren(...entries);
    this.element.style.left = `${Math.round(at.x)}px`;
    this.element.style.top = `${Math.round(at.y)}px`;
    this.element.hidden = false;
    (this.element.querySelector('button:not(:disabled)') as HTMLButtonElement | null)?.focus();
  }

  close(): void {
    this.element.hidden = true;
  }
}
