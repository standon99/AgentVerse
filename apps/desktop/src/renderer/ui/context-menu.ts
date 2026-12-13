import type { ScreenPoint } from '../input/pointer-source.js';
import { usingTouch } from '../input/input-kind.js';
import { el } from './dom.js';

export interface MenuItem {
  readonly label: string;
  readonly enabled: boolean;
  /** A line of smaller text under the label. */
  readonly description?: Text;
  /** Extra content under the button (for example an expanded Usage panel). */
  readonly detail?: HTMLElement;
  /** When true, the click runs but the menu stays open. */
  readonly keepOpen?: boolean;
  /** Starts a new group: a groove is drawn above the item. */
  readonly separatorBefore?: boolean;
  readonly headingBefore?: { readonly title: string; readonly note: string | null };
  /** For a menu of choices: true marks the current one, false leaves room for the mark. Left out in ordinary menus. */
  readonly checked?: boolean;
  run(): void;
}

/** Kept clear between the menu and the window edge. */
const EDGE_MARGIN = 8;

/** A small menu at a screen point. Items run their command and close the menu, unless `keepOpen`. */
export class ContextMenu {
  private readonly element: HTMLUListElement;
  private onCloseListener: (() => void) | undefined;
  private at: ScreenPoint = { x: 0, y: 0 };

  constructor(private readonly layer: HTMLElement) {
    this.element = el('ul', { className: 'context-menu', attrs: { role: 'menu' } });
    this.element.hidden = true;
    layer.append(this.element);
    // A turned screen or a resized window must not leave an open menu outside it.
    window.addEventListener('resize', () => {
      if (this.isOpen) this.place();
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Called the next time this menu closes (item pick, dismiss, or another open). */
  onClose(listener: () => void): void {
    this.onCloseListener = listener;
  }

  /** @param title an optional line above the items, saying what they act on. */
  open(at: ScreenPoint, items: readonly MenuItem[], title?: string): void {
    if (!this.element.hidden) this.notifyClosed();
    const entries = items.flatMap((item) => {
      const entry = el('li', { className: item.separatorBefore && !item.headingBefore ? 'separated' : '', attrs: { role: item.checked === undefined ? 'menuitem' : 'none' } },
        el('button', { text: item.label, attrs: item.checked === undefined
          ? { type: 'button' }
          : { type: 'button', role: 'menuitemradio', 'aria-checked': String(item.checked) } },
        item.description && el('span', { className: 'context-menu-description' }, item.description)),
        item.detail,
      );
      const control = entry.firstElementChild as HTMLButtonElement;
      control.disabled = !item.enabled;
      control.addEventListener('click', () => {
        if (!item.keepOpen) this.close();
        item.run();
      });
      if (!item.headingBefore) return [entry];
      const { title, note } = item.headingBefore;
      return [
        el('li', { className: item.separatorBefore ? 'context-menu-title separated' : 'context-menu-title', text: title, attrs: { role: 'presentation' } }),
        ...(note ? [el('li', { className: 'context-menu-note', text: note, attrs: { role: 'presentation' } })] : []),
        entry,
      ];
    });
    const heading = title ? [el('li', { className: 'context-menu-title', text: title, attrs: { role: 'presentation' } })] : [];
    this.element.replaceChildren(...heading, ...entries);
    this.element.hidden = false;
    this.at = at;
    this.place();
    // A finger needs no item marked for the keys.
    if (!usingTouch()) (this.element.querySelector('button:not(:disabled)') as HTMLButtonElement | null)?.focus();
  }

  /** Long menus near an edge open towards the middle instead of running off the window. */
  private place(): void {
    const width = this.element.offsetWidth;
    const height = this.element.offsetHeight;
    const maxX = Math.max(EDGE_MARGIN, this.layer.clientWidth - width - EDGE_MARGIN);
    const maxY = Math.max(EDGE_MARGIN, this.layer.clientHeight - height - EDGE_MARGIN);
    this.element.style.left = `${Math.round(Math.min(this.at.x, maxX))}px`;
    this.element.style.top = `${Math.round(Math.min(this.at.y, maxY))}px`;
  }

  close(): void {
    if (this.element.hidden) return;
    this.element.hidden = true;
    this.notifyClosed();
  }

  private notifyClosed(): void {
    const listener = this.onCloseListener;
    this.onCloseListener = undefined;
    listener?.();
  }
}
