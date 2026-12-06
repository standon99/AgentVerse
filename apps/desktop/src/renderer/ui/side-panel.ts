import { button, el } from './dom.js';

/** A panel that slides in from the right edge, with a title and a close button. */
export class SidePanel {
  readonly body: HTMLDivElement;
  private readonly element: HTMLElement;
  private readonly title: HTMLHeadingElement;
  private readonly closeListeners = new Set<() => void>();

  constructor(layer: HTMLElement, className: string) {
    this.title = el('h2');
    this.body = el('div', { className: 'panel-body' });
    const header = el('header', { className: 'panel-header' }, this.title, button('Close', () => this.close(), 'button quiet'));
    this.element = el('aside', { className: `side-panel ${className}`, attrs: { 'aria-hidden': 'true' } }, header, this.body);
    layer.append(this.element);
    this.element.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        this.close();
      }
    });
  }

  get isOpen(): boolean {
    return this.element.classList.contains('open');
  }

  setTitle(text: string): void {
    this.title.textContent = text;
  }

  open(): void {
    this.element.classList.add('open');
    this.element.setAttribute('aria-hidden', 'false');
  }

  close(): void {
    if (!this.isOpen) {
      return;
    }
    this.element.classList.remove('open');
    this.element.setAttribute('aria-hidden', 'true');
    this.closeListeners.forEach((listener) => listener());
  }

  onClose(listener: () => void): void {
    this.closeListeners.add(listener);
  }
}
