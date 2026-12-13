import { MAX_FACT_LENGTH, type LibraryFact } from '@agentverse/protocol';
import type { LibraryState } from '../game/library-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import { focusForTyping } from '../input/input-kind.js';
import { button, el } from './dom.js';
import type { InlineConfirm } from './inline-confirm.js';
import { BUILD_FIRST, countText, emptyText, factByline, filterFacts, sharersText } from './library-model.js';
import { SidePanel } from './side-panel.js';

/**
 * The library: every fact the villagers keep, newest first, with who wrote it and when; a search
 * field that filters as you type; a field to add a fact of your own; how full it is; and who
 * shares it. Opened by clicking the library building. Everything goes through commands.
 */
export class LibraryPanel {
  private readonly panel: SidePanel;
  private readonly search: HTMLInputElement;
  private readonly addField: HTMLInputElement;
  private readonly addButton: HTMLButtonElement;
  private readonly notice: HTMLParagraphElement;
  private readonly count: HTMLSpanElement;
  private readonly list: HTMLUListElement;
  private readonly sharers: HTMLParagraphElement;

  constructor(
    layer: HTMLElement,
    private readonly library: LibraryState,
    private readonly commands: CommandRegistry<VillageCommands>,
    private readonly confirm: InlineConfirm,
  ) {
    this.panel = new SidePanel(layer, 'library-panel');
    this.panel.setTitle('Library');
    this.search = el('input', { attrs: { type: 'search', autocomplete: 'off', placeholder: 'Search the facts', 'aria-label': 'Search the facts' } });
    this.search.addEventListener('input', () => this.render());
    this.addField = el('input', { attrs: { type: 'text', autocomplete: 'off', placeholder: 'Add a fact of your own', 'aria-label': 'A fact to add' } });
    this.addField.maxLength = MAX_FACT_LENGTH;
    this.addField.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        this.add();
      }
    });
    this.addButton = button('Add', () => this.add(), 'button primary');
    this.notice = el('p', { className: 'notice' });
    this.notice.hidden = true;
    this.count = el('span', { className: 'muted small library-count' });
    this.list = el('ul', { className: 'library-list' });
    this.sharers = el('p', { className: 'muted small' });

    this.panel.body.append(
      el('section', { className: 'settings-section' }, el('div', { className: 'library-add' }, this.addField, this.addButton), this.notice),
      el('section', { className: 'settings-section' }, el('div', { className: 'library-heading' }, el('h3', { text: 'Facts' }), this.count), this.search, this.list),
      el('section', { className: 'settings-section' }, el('h3', { text: 'Who shares it' }), this.sharers),
    );
    this.panel.onClose(() => this.confirm.close());
    library.subscribe(() => this.render());
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  coveredWidth(viewportWidth: number): number {
    return this.panel.coveredWidth(viewportWidth);
  }

  /** Pixels at the bottom of the window hidden by this panel as a sheet; see SidePanel.coveredHeight. */
  coveredHeight(viewport: { readonly width: number; readonly height: number }): number {
    return this.panel.coveredHeight(viewport);
  }

  open(): void {
    this.panel.open();
    this.notice.hidden = true;
    this.render();
    focusForTyping(this.search);
  }

  close(): void {
    this.panel.close();
  }

  /** Shows why the last add was refused, or nothing. */
  showRefusal(reason: string | undefined): void {
    this.notice.textContent = reason ?? '';
    this.notice.hidden = reason === undefined;
  }

  private add(): void {
    const text = this.addField.value.trim();
    if (text.length === 0 || !this.library.isOpen) return;
    this.commands.execute('library.command', { command: { type: 'add', text } });
    this.addField.value = '';
  }

  private render(): void {
    const view = this.library.current;
    if (!view || !this.panel.isOpen) return;
    this.panel.setSubtitle(view.open ? '' : BUILD_FIRST, view.open ? 'normal' : 'alert');
    this.addField.disabled = !view.open;
    this.addButton.disabled = !view.open;
    this.count.textContent = countText(view);
    this.sharers.textContent = sharersText(view);
    const shown = filterFacts(view.facts, this.search.value);
    this.list.replaceChildren(
      ...(shown.length === 0
        ? [el('li', { className: 'muted small', text: emptyText(view, this.search.value) })]
        : shown.map((fact) => this.item(fact))),
    );
  }

  private item(fact: LibraryFact): HTMLLIElement {
    const remove = button('×', () => {
      const box = remove.getBoundingClientRect();
      this.confirm.open({ x: box.left + box.width / 2, y: box.top }, 'Remove this fact from the library?', [
        { label: 'Remove', kind: 'danger', run: () => this.commands.execute('library.command', { command: { type: 'remove', id: fact.id } }) },
        { label: 'Keep', kind: 'plain', run: () => undefined },
      ]);
    }, 'pixel-close');
    remove.setAttribute('aria-label', 'Remove this fact');
    remove.title = 'Remove';
    return el(
      'li',
      { className: 'library-item' },
      el('div', {}, el('div', { className: 'library-text', text: fact.text }), el('div', { className: 'muted small', text: factByline(fact) })),
      remove,
    );
  }
}
