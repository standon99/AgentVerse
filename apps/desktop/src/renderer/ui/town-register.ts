import type { ImportBridge, VillagerId, VillagerView } from '@agentverse/protocol';
import type { VillageState } from '../game/village-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { ScreenPoint } from '../input/pointer-source.js';
import type { ContextMenu } from './context-menu.js';
import { button, el } from './dom.js';
import { ImportView } from './import-view.js';
import type { InlineConfirm } from './inline-confirm.js';
import { lookMenuEntries, registerRows, removeQuestion, type LookChoice, type RegisterRow } from './register-model.js';

export interface TownRegisterDeps {
  readonly village: VillageState;
  readonly commands: CommandRegistry<VillageCommands>;
  /** The app's menu and small question, shown over the panel. */
  readonly menu: ContextMenu;
  readonly confirm: InlineConfirm;
  /** Every look the art offers, by name. */
  readonly looks: readonly LookChoice[];
  /** Paints a small portrait in the villager's look. */
  readonly portrait: (view: VillagerView) => HTMLCanvasElement;
  /** Lists chats from elsewhere and moves one in. */
  readonly importer: ImportBridge;
  readonly notify: (text: string, tone: 'info' | 'refusal') => void;
}

/** The elements of one row, kept so a row is updated in place rather than rebuilt. */
interface RowParts {
  row: RegisterRow;
  preset: string | undefined;
  readonly element: HTMLLIElement;
  readonly portrait: HTMLButtonElement;
  readonly name: HTMLButtonElement;
  readonly state: HTMLSpanElement;
  readonly title: HTMLButtonElement;
  readonly remove: HTMLButtonElement;
}

/**
 * The town register at the top of the town hall: everyone who lives in the village with the
 * title of their conversation and what they are doing. A row opens the villager's conversation;
 * its portrait chooses a look, its title can be renamed in place, and its cross removes the
 * villager after a question. Rows are kept and updated in place, so a title being typed survives
 * the snapshots that keep arriving.
 */
export class TownRegister {
  readonly element: HTMLElement;
  private readonly list: HTMLUListElement;
  private readonly count: HTMLSpanElement;
  private readonly rows = new Map<VillagerId, RowParts>();
  /** The villager whose title is being typed; its row is not moved meanwhile, so the field keeps focus. */
  private editing: VillagerId | undefined;
  private readonly registerParts: HTMLDivElement;
  private readonly importView: ImportView;

  constructor(private readonly deps: TownRegisterDeps) {
    this.list = el('ul', { className: 'register-list', attrs: { 'aria-label': 'Villagers' } });
    this.count = el('span', { className: 'muted small' });
    const add = button('New villager', () => deps.commands.execute('villager.add', {}), 'button');
    add.title = 'Someone new moves in, on the free simulated agent';
    const importChats = button('Import chats', () => this.showImport(true), 'button');
    importChats.title = 'Move in a Claude Code session or a claude.ai conversation as a villager';
    this.importView = new ImportView({ importer: deps.importer, notify: deps.notify, onBack: () => this.showImport(false), now: () => Date.now() });
    this.importView.element.hidden = true;
    this.registerParts = el('div', {}, el('h3', { text: 'Register' }), this.list, el('div', { className: 'settings-actions' }, this.count, importChats, add));
    this.element = el('section', { className: 'settings-section register' }, this.registerParts, this.importView.element);
  }

  /** Swaps the register's list for the import view, or back. */
  private showImport(show: boolean): void {
    this.deps.menu.close();
    this.deps.confirm.close();
    if (show) this.importView.open();
    else this.importView.close();
    this.importView.element.hidden = !show;
    this.registerParts.hidden = show;
    if (!show) this.render();
  }

  /** Brings every row up to date with the latest snapshot. */
  render(): void {
    const views = new Map(this.deps.village.current.villagers.map((v) => [v.profile.id, v]));
    const rows = registerRows([...views.values()]);
    for (const row of rows) {
      const view = views.get(row.villagerId);
      if (!view) continue;
      const parts = this.rows.get(row.villagerId) ?? this.createRow(row);
      this.updateRow(parts, row, view);
    }
    for (const [id, parts] of this.rows) {
      if (!views.has(id)) {
        parts.element.remove();
        this.rows.delete(id);
        if (this.editing === id) this.editing = undefined;
      }
    }
    const order = rows.map((row) => this.rows.get(row.villagerId)?.element).filter((element): element is HTMLLIElement => element !== undefined);
    const current = [...this.list.children];
    const moved = order.length !== current.length || order.some((element, i) => element !== current[i]);
    if (moved && this.editing === undefined) this.list.replaceChildren(...order);
    else if (moved) for (const element of order) if (!element.isConnected) this.list.append(element);
    this.count.textContent = rows.length === 1 ? '1 villager lives here' : `${rows.length} villagers live here`;
  }

  /** Puts away the register's menu and question, and the import view, so the town hall reopens on the register. */
  close(): void {
    this.deps.menu.close();
    this.deps.confirm.close();
    if (!this.importView.element.hidden) this.showImport(false);
  }

  private createRow(row: RegisterRow): RowParts {
    const id = row.villagerId;
    const parts: RowParts = {
      row,
      preset: undefined,
      element: el('li', { className: 'register-row' }),
      portrait: button('', () => this.openLookMenu(id), 'register-portrait portrait-slot'),
      name: el('button', { className: 'register-name', attrs: { type: 'button' } }),
      state: el('span', { className: 'register-state' }),
      title: button('', () => this.startEditing(id), 'register-title'),
      remove: button('×', () => this.askToRemove(id), 'pixel-close register-remove'),
    };
    parts.element.append(
      parts.portrait,
      el('div', { className: 'register-text' }, el('div', { className: 'register-line' }, parts.name, parts.state), parts.title),
      parts.remove,
    );
    // The row itself opens the conversation, as clicking the villager does; its controls do their own thing.
    parts.element.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('.register-portrait, .register-title, .register-remove, input')) return;
      this.deps.commands.execute('villager.primary', { villagerId: id });
    });
    this.rows.set(id, parts);
    return parts;
  }

  private updateRow(parts: RowParts, row: RegisterRow, view: VillagerView): void {
    parts.row = row;
    parts.element.classList.toggle('attention', row.attention);
    parts.name.textContent = row.name;
    parts.name.title = `Show ${row.name}`;
    parts.state.textContent = row.state;
    parts.title.textContent = row.title;
    parts.title.classList.toggle('muted', !row.hasTitle);
    parts.title.title = row.titleManual ? 'Named by you. Click to rename; leave it empty for the automatic title.' : 'Click to rename';
    parts.title.setAttribute('aria-label', `Chat title: ${row.title}. Rename`);
    parts.portrait.setAttribute('aria-label', `Choose ${row.name}'s look`);
    parts.portrait.title = 'Choose a look';
    parts.remove.setAttribute('aria-label', `Remove ${row.name}`);
    parts.remove.title = 'Remove from the village';
    if (parts.preset !== row.preset) {
      parts.preset = row.preset;
      parts.portrait.replaceChildren(this.deps.portrait(view));
    }
  }

  private openLookMenu(id: VillagerId): void {
    const parts = this.rows.get(id);
    if (!parts) return;
    const box = parts.portrait.getBoundingClientRect();
    const items = lookMenuEntries(this.deps.looks, parts.row.preset).map((entry) => ({
      label: entry.label,
      enabled: true,
      checked: entry.checked,
      run: () => this.deps.commands.execute('villager.update', { villagerId: id, patch: { look: { preset: entry.id } } }),
    }));
    this.deps.confirm.close();
    this.deps.menu.open({ x: box.left, y: box.bottom + 4 }, items, `${parts.row.name}'s look`);
  }

  /** The question in place; mid-turn or for the last villager it only says why not, with nothing to press but OK. */
  private askToRemove(id: VillagerId): void {
    const parts = this.rows.get(id);
    if (!parts) return;
    const box = parts.remove.getBoundingClientRect();
    const at: ScreenPoint = { x: box.left + box.width / 2, y: box.top };
    const { row } = parts;
    this.deps.menu.close();
    if (row.removeRefusal !== undefined) {
      this.deps.confirm.open(at, row.removeRefusal, [{ label: 'OK', kind: 'plain', run: () => undefined }]);
      return;
    }
    this.deps.confirm.open(at, removeQuestion(row.name), [
      { label: 'Remove', kind: 'danger', run: () => this.deps.commands.execute('villager.remove', { villagerId: id }) },
      { label: 'Keep', kind: 'plain', run: () => undefined },
    ]);
  }

  /** Swaps the title for a text field: Enter (or leaving it) saves, Escape cancels, empty returns to automatic. */
  private startEditing(id: VillagerId): void {
    const parts = this.rows.get(id);
    if (!parts || this.editing !== undefined) return;
    this.editing = id;
    const before = parts.row.hasTitle ? parts.row.title : '';
    const input = el('input', {
      className: 'register-title-input',
      attrs: { type: 'text', maxlength: '80', autocomplete: 'off', placeholder: 'Empty for the automatic title', 'aria-label': `Chat title for ${parts.row.name}` },
    });
    input.value = before;
    let finished = false;
    const finish = (save: boolean): void => {
      if (finished) return;
      finished = true;
      this.editing = undefined;
      input.replaceWith(parts.title);
      if (save && input.value.trim() !== before) {
        this.deps.commands.execute('villager.update', { villagerId: id, patch: { chatTitle: input.value } });
      }
      this.render();
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        // Only the edit is cancelled, not the whole panel.
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    parts.title.replaceWith(input);
    input.focus();
    input.select();
  }
}
