import type { AppSnapshot, VillagerId, VillagerView } from '@agentverse/protocol';
import type { VillageState } from '../game/village-state.js';
import { isEditable } from '../input/standalone-bindings.js';
import { button, el, markMatch } from './dom.js';
import { planSearch, SEARCH_ROW_LIMIT, searchKey, searchVillage, type SearchResult } from './search-model.js';

const MIN_FIELD_WIDTH = 180;
const FIELD_WIDTH = 280;
const SEARCH_SLICE_MS = 8;

export class SearchBar {
  private readonly root = el('div', { className: 'village-search' });
  private readonly input = el('input', { attrs: {
    type: 'text', placeholder: 'Search', 'aria-label': 'Search villagers and chats',
    role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': 'village-search-results', 'aria-expanded': 'false',
    autocomplete: 'off', maxlength: '200',
  } });
  private readonly field = el('div', { className: 'button village-search-field' }, this.glyph(), this.input);
  private readonly toggle = button('', () => this.focus(), 'button village-search-toggle');
  private readonly list = el('div', { className: 'village-search-results', attrs: { id: 'village-search-results' } });
  private readonly options = el('div', { attrs: { role: 'listbox', 'aria-label': 'Search results' } });
  private readonly empty = el('div', { className: 'village-search-empty', text: 'No villager or chat matches', attrs: { role: 'status' } });
  private results: SearchResult[] = [];
  private active = -1;
  private picked: VillagerId | undefined;
  private settled = false;
  private timer: number | undefined;
  private revision = 0;
  private snapshot: AppSnapshot;
  private matching = new Set<VillagerId>();

  constructor(
    layer: HTMLElement,
    corner: HTMLElement,
    private readonly state: VillageState,
    private readonly portrait: (view: VillagerView) => HTMLElement,
    private readonly pick: (result: SearchResult) => void,
    private readonly clearChatMatch: () => void,
  ) {
    this.snapshot = state.current;
    this.toggle.setAttribute('aria-label', 'Search villagers and chats');
    this.toggle.append(this.glyph());
    this.list.append(this.options, this.empty);
    this.root.append(this.field, this.toggle, this.list);
    layer.append(this.root);
    this.list.hidden = true;

    const layout = (): void => {
      const bounds = layer.getBoundingClientRect();
      const controls = corner.getBoundingClientRect();
      const gap = 10;
      const leftEdge = controls.right - bounds.left + gap;
      // A host can keep the bar off the screen's own edge with padding on the layer.
      const room = bounds.width - (Number.parseFloat(getComputedStyle(layer).paddingRight) || 0);
      // An open panel on the right takes its width out of the room the bar has.
      // One as wide as the window is a sheet at the bottom, and takes nothing.
      const rightEdge = Array.from(document.querySelectorAll('.side-panel.open'), (panel) => panel.getBoundingClientRect())
        .reduce((edge, panel) => (panel.width >= bounds.width ? edge : Math.min(edge, panel.left - bounds.left)), room);
      const available = rightEdge - leftEdge - gap;
      const focused = document.activeElement === this.input;
      const compact = available < MIN_FIELD_WIDTH;
      const below = compact && (focused || available < 40);
      const buttonHeight = corner.firstElementChild?.getBoundingClientRect().height;
      const width = compact && !focused ? Math.max(36, buttonHeight ?? 0) : Math.min(FIELD_WIDTH, below ? rightEdge - 2 * gap : available);
      const left = Math.max(below ? gap : leftEdge, Math.min((bounds.width - width) / 2, rightEdge - gap - width));
      if (buttonHeight) this.root.style.setProperty('--search-height', `${buttonHeight}px`);
      this.root.style.width = `${width}px`;
      this.root.style.left = `${left}px`;
      const top = below ? controls.bottom - bounds.top + gap : controls.top - bounds.top;
      this.root.style.top = `${top}px`;
      layer.style.setProperty('--search-bottom', `${top + (buttonHeight ?? 32) + gap}px`);
      this.field.hidden = compact && !focused;
      this.toggle.hidden = !this.field.hidden;
    };
    const observer = new ResizeObserver(layout);
    observer.observe(layer);
    observer.observe(corner);
    // Panels slide in and out: lay out when one starts to move and again when it has settled.
    const isPanel = (node: EventTarget | null): boolean => node instanceof HTMLElement && node.classList.contains('side-panel');
    new MutationObserver((changes) => { if (changes.some((change) => isPanel(change.target))) layout(); })
      .observe(document.body, { attributes: true, attributeFilter: ['class'], subtree: true });
    document.body.addEventListener('transitionend', (event) => { if (isPanel(event.target)) layout(); });
    this.input.addEventListener('focus', () => {
      layout();
      this.render();
    });
    this.input.addEventListener('blur', () => {
      this.active = -1;
      layout();
      this.render();
    });
    document.addEventListener('keydown', (event) => {
      if (event.isComposing || event.altKey) return;
      const find = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f';
      const slash = event.key === '/' && !event.ctrlKey && !event.metaKey && !isEditable(event.target);
      if (event.key === 'Escape' && event.target !== this.input && this.input.value) {
        event.preventDefault();
        event.stopPropagation();
        this.clear();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      }
      if (find || slash) {
        event.preventDefault();
        event.stopPropagation();
        this.focus();
      }
    }, true);
    this.input.addEventListener('input', () => this.schedule(true));
    this.input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (!event.isComposing) this.onKey(event);
    });
    // Pressing a result must not take the focus from the field: that hides the list, and the click
    // would then land on nothing. A finger in Safari moves the focus with the mouse event that follows.
    for (const press of ['pointerdown', 'mousedown'] as const) this.list.addEventListener(press, (event) => event.preventDefault());
    this.state.subscribe(() => {
      if (this.snapshot === state.current) return;
      this.snapshot = state.current;
      if (this.input.value) this.schedule(false);
    });
    layout();
  }

  get matches(): ReadonlySet<VillagerId> {
    return this.matching;
  }

  get hovered(): VillagerId | undefined {
    return this.results[this.active]?.id;
  }

  get selected(): VillagerId | undefined {
    return this.picked;
  }

  private glyph(): HTMLElement {
    return el('span', { className: 'village-search-glyph', attrs: { 'aria-hidden': 'true' } });
  }

  private focus(): void {
    this.field.hidden = false;
    this.input.focus();
  }

  private schedule(edited: boolean): void {
    if (!edited && this.timer !== undefined) return;
    if (edited) {
      this.clearChatMatch();
      this.picked = undefined;
      this.setResults([], false);
    }
    window.clearTimeout(this.timer);
    this.timer = undefined;
    const revision = ++this.revision;
    const plan = planSearch(this.input.value, performance.now());
    if (!plan) return;
    this.timer = window.setTimeout(() => {
      const snapshot = this.snapshot;
      const search = searchVillage(snapshot.villagers, plan.query);
      const work = (): void => {
        if (revision !== this.revision) return;
        const deadline = performance.now() + SEARCH_SLICE_MS;
        do {
          const step = search.next();
          if (step.done) {
            this.timer = undefined;
            this.setResults(step.value, true);
            if (snapshot !== this.snapshot) this.schedule(false);
            return;
          }
        } while (performance.now() < deadline);
        this.timer = window.setTimeout(work, 0);
      };
      work();
    }, Math.max(0, plan.due - performance.now()));
  }

  private setResults(results: SearchResult[], settled: boolean): void {
    const activeId = this.hovered;
    this.results = results;
    this.active = results.slice(0, SEARCH_ROW_LIMIT).findIndex((result) => result.id === activeId);
    this.matching = new Set(results.map((result) => result.id));
    if (this.picked && !this.matching.has(this.picked)) this.picked = undefined;
    this.settled = settled;
    this.render();
  }

  private render(): void {
    const open = this.settled && document.activeElement === this.input;
    this.list.hidden = !open;
    this.input.setAttribute('aria-expanded', String(open));
    this.input.removeAttribute('aria-activedescendant');
    if (!open) return;
    this.empty.hidden = this.results.length > 0;
    this.options.replaceChildren(...this.results.slice(0, SEARCH_ROW_LIMIT).map((result, index) => {
      const row = button('', () => this.choose(result), 'village-search-row');
      row.id = `village-search-row-${index}`;
      row.tabIndex = -1;
      row.setAttribute('role', 'option');
      const view = this.state.villager(result.id);
      const name = markMatch(el('span', { className: 'village-search-name' }), result.name, result.nameRange);
      const title = result.title && markMatch(el('span', { className: 'village-search-line' }), result.title.text, result.title.range);
      const chat = result.chat && el('span', { className: 'village-search-chat' },
        markMatch(el('span', { className: 'village-search-line' }), result.chat.text, result.chat.range),
        result.messageCount > 1 && el('span', { text: `+${result.messageCount - 1} more` }),
      );
      row.append(el('span', { className: 'portrait-slot village-search-portrait' }, view && this.portrait(view)),
        el('span', { className: 'village-search-text' }, name, title, chat));
      row.addEventListener('pointerenter', () => this.activate(index));
      row.addEventListener('pointerleave', () => { if (this.active === index) this.activate(-1); });
      return row;
    }));
    this.activate(this.active);
  }

  private activate(index: number): void {
    this.active = index;
    Array.from(this.options.children).forEach((row, rowIndex) => row.setAttribute('aria-selected', String(index === rowIndex)));
    if (index < 0) this.input.removeAttribute('aria-activedescendant');
    else this.input.setAttribute('aria-activedescendant', `village-search-row-${index}`);
  }

  private onKey(event: KeyboardEvent): void {
    const move = searchKey(event.key, this.active, this.list.hidden ? 0 : Math.min(this.results.length, SEARCH_ROW_LIMIT));
    if (!move) return;
    event.preventDefault();
    if (move.action === 'clear') {
      this.clear();
    } else if (move.action === 'move') {
      this.activate(move.index);
      this.options.children[move.index]?.scrollIntoView({ block: 'nearest' });
    } else {
      const result = this.results[move.index];
      if (result) this.choose(result);
    }
  }

  private clear(): void {
    this.input.value = '';
    this.schedule(true);
    this.input.blur();
  }

  private choose(result: SearchResult): void {
    this.picked = result.id;
    this.input.blur();
    this.pick(result);
  }
}
