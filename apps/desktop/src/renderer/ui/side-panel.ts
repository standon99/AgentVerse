import { button, el } from './dom.js';

/** A panel that slides in from the right edge, with a title, an optional subtitle and a close button. */
export class SidePanel {
  readonly body: HTMLDivElement;
  readonly element: HTMLElement;
  private readonly title: HTMLHeadingElement;
  private readonly subtitle: HTMLParagraphElement;
  private readonly closeListeners = new Set<() => void>();

  constructor(layer: HTMLElement, className: string) {
    this.title = el('h2');
    this.subtitle = el('p', { className: 'panel-subtitle' });
    this.subtitle.hidden = true;
    this.body = el('div', { className: 'panel-body' });
    const close = button('×', () => this.close(), 'pixel-close panel-close');
    close.setAttribute('aria-label', 'Close');
    close.title = 'Close (Esc)';
    const header = el('header', { className: 'panel-header' }, el('div', { className: 'panel-heading' }, this.title, this.subtitle), close);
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

  /**
   * How many pixels at the right of a viewport this panel hides, including its frame and margin.
   * Follows the slide animation, so whatever avoids the panel moves with it. Nothing for a sheet.
   */
  coveredWidth(viewportWidth: number): number {
    if (!this.isOpen) {
      return 0;
    }
    const { left, width } = this.element.getBoundingClientRect();
    return width >= viewportWidth ? 0 : Math.max(0, Math.ceil(viewportWidth - left));
  }

  /**
   * How many pixels at the bottom of a viewport this panel hides when the styles make it a sheet as
   * wide as the viewport (a narrow screen); nothing when it stands at the right.
   */
  coveredHeight(viewport: { readonly width: number; readonly height: number }): number {
    if (!this.isOpen) {
      return 0;
    }
    const { top, width } = this.element.getBoundingClientRect();
    return width >= viewport.width ? Math.max(0, Math.ceil(viewport.height - top)) : 0;
  }

  setTitle(text: string): void {
    this.title.textContent = text;
  }

  /** A line under the title, for example the villager's state. Empty text hides it. */
  setSubtitle(text: string, tone: 'normal' | 'alert' = 'normal'): void {
    this.subtitle.textContent = text;
    this.subtitle.hidden = text.length === 0;
    this.subtitle.classList.toggle('alert', tone === 'alert');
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
