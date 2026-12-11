import { button, el } from './dom.js';
import type { TownHallSection } from './town-hall-section.js';

/** The two views inside the Town hall. */
export type TownHallTab = 'orchestrator' | 'settings';

let nextId = 0;

/** Keeps the selected tab and renders the supplied settings sections in order. */
export class TownHallTabs {
  readonly element: HTMLDivElement;
  readonly orchestrator: HTMLDivElement;
  private readonly settings: HTMLDivElement;
  private readonly tabs: Record<TownHallTab, HTMLButtonElement>;
  private selected: TownHallTab = 'orchestrator';

  constructor(sections: readonly TownHallSection[], private readonly onTabChange?: (tab: TownHallTab) => void) {
    const prefix = 'town-hall-' + ++nextId;
    this.tabs = {
      orchestrator: button('Orchestrator', () => this.select('orchestrator')),
      settings: button('Settings', () => this.select('settings')),
    };
    this.orchestrator = el('div', { className: 'town-hall-orchestrator' });
    this.settings = el('div', {}, ...sections.map(({ id, title, element }) =>
      el('section', { className: 'settings-section', attrs: { 'data-section': id } }, el('h3', { text: title }), element),
    ));
    const tabList = el('div', { className: 'settings-actions town-hall-tabs', attrs: { role: 'tablist', 'aria-label': 'Town hall' } },
      this.tabs.orchestrator, this.tabs.settings);
    for (const name of ['orchestrator', 'settings'] as const) {
      const tab = this.tabs[name];
      const panel = this[name];
      tab.id = prefix + '-' + name + '-tab';
      panel.id = prefix + '-' + name;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panel.tabIndex = 0;
      tab.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const target = event.key === 'Home' ? 'orchestrator' : event.key === 'End' ? 'settings' :
          name === 'orchestrator' ? 'settings' : 'orchestrator';
        this.select(target);
        this.focus();
      });
    }
    this.element = el('div', {}, tabList, this.orchestrator, this.settings);
    this.select(this.selected);
  }

  get active(): TownHallTab {
    return this.selected;
  }

  focus(): void {
    this.tabs[this.selected].focus();
  }

  select(name: TownHallTab): void {
    // Never leave a typed key sitting in a hidden field.
    if (name !== 'settings') this.clearPasswords();
    if (this.selected !== name) this.onTabChange?.(name);
    this.selected = name;
    for (const tab of ['orchestrator', 'settings'] as const) {
      const active = tab === name;
      this[tab].hidden = !active;
      this.tabs[tab].tabIndex = active ? 0 : -1;
      this.tabs[tab].classList.toggle('primary', active);
      this.tabs[tab].setAttribute('aria-selected', String(active));
    }
  }

  clearPasswords(): void {
    for (const input of this.settings.querySelectorAll<HTMLInputElement>('input[type="password"]')) input.value = '';
  }
}
