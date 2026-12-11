import type { BaseMapInfo, MapCommand, MapsBridge, MapsReply, MapsView, SavedMapInfo } from '@agentverse/protocol';
import { button, el } from './dom.js';
import type { InlineConfirm } from './inline-confirm.js';
import { mapConfirmation, mapResult, newestMaps } from './maps-section-model.js';
import type { TownHallSection } from './town-hall-section.js';

/** Makes the Maps section for the Town hall's Settings tab. */
export function createMapsSection(bridge: MapsBridge, confirm: InlineConfirm): TownHallSection {
  const current = el('p', { className: 'maps-current' }, 'Reading the current map…');
  const baseHeading = el('h4', { text: 'Base maps' });
  const baseList = el('ul', { className: 'maps-list' });
  baseHeading.hidden = true;
  baseList.hidden = true;
  const list = el('ul', { className: 'maps-list' });
  const none = el('p', { className: 'muted small', text: 'No saved maps yet.' });
  // Its space is reserved in the stylesheet, so the section does not move when the line changes.
  const result = el('p', { className: 'maps-result', attrs: { role: 'status' } });

  const name = el('input', { attrs: { type: 'text', maxlength: '120', 'aria-label': 'Map name', placeholder: 'Map name' } });
  const seed = el('input', { attrs: { type: 'text', maxlength: '256', 'aria-label': 'Optional seed', placeholder: 'Optional seed' } });
  let view: MapsView | undefined;
  let busy = false;

  function show(reply: MapsReply): void {
    result.textContent = mapResult(reply);
    if (!reply.ok) return;
    view = reply.view;
    const { name, width, height, seed } = view.current;
    current.textContent = `${name ?? 'Current map'} · ${width} × ${height} · Seed ${seed}`;
    baseHeading.hidden = view.base.length === 0;
    baseList.hidden = baseHeading.hidden;
    baseList.replaceChildren(...view.base.map(baseRow));
    list.replaceChildren(...newestMaps(view.saved).map(row));
    none.hidden = view.saved.length > 0;
  }

  async function run(command: MapCommand): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      show(await bridge.mapCommand(command));
    } catch {
      result.textContent = 'The map request could not be completed.';
    } finally {
      busy = false;
    }
  }

  function action(label: string, getCommand: () => MapCommand, getName?: () => string | undefined, className = 'button'): HTMLButtonElement {
    const control = button(label, () => {
      if (busy) return;
      const command = getCommand();
      const question = mapConfirmation(command, getName?.());
      if (!question) {
        void run(command);
        return;
      }
      const bounds = control.getBoundingClientRect();
      confirm.open({ x: bounds.left + bounds.width / 2, y: bounds.top }, question, [
        { label, kind: 'danger', run: () => { void run(command); } },
        { label: 'Cancel', kind: 'plain', run: () => undefined },
      ]);
    }, className);
    return control;
  }

  function baseRow(base: BaseMapInfo): HTMLElement {
    return el('li', { className: 'maps-row' },
      el('p', { className: 'maps-name', text: base.name }),
      el('p', { className: 'muted small', text: base.description }),
      el('p', { className: 'muted small', text: `${base.width} × ${base.height} · ${base.buildings} buildings` }),
      el('div', { className: 'maps-actions' },
        action('Load', () => ({ type: 'load-base', id: base.id }), () => base.name, 'button primary'),
      ),
    );
  }

  function row(saved: SavedMapInfo): HTMLElement {
    const rename = el('input', { attrs: { type: 'text', maxlength: '120', 'aria-label': `New name for ${saved.name}` } });
    rename.value = saved.name;
    // The name field stays out of the way until Rename is pressed.
    const renaming = el('div', { className: 'maps-rename' }, rename, action('Save name', () => ({ type: 'rename', id: saved.id, name: rename.value })));
    renaming.hidden = true;
    const startRename = button('Rename', () => {
      renaming.hidden = !renaming.hidden;
      if (!renaming.hidden) rename.focus();
    }, 'button');
    return el('li', { className: 'maps-row' },
      el('p', { className: 'maps-name', text: saved.name }),
      el('p', { className: 'muted small', text: `${saved.width} × ${saved.height} · seed ${saved.seed} · ${saved.buildings} buildings · saved ${new Date(saved.savedAt).toLocaleString()}` }),
      el('div', { className: 'maps-actions' },
        action('Load', () => ({ type: 'load', id: saved.id }), () => saved.name, 'button primary'),
        startRename,
        action('Export', () => ({ type: 'export', id: saved.id })),
        action('Delete', () => ({ type: 'delete', id: saved.id }), () => saved.name, 'button danger'),
      ),
      renaming,
    );
  }

  const save = action('Save this map as…', () => {
    const key = name.value.trim().normalize('NFC').toLowerCase();
    const replace = view?.saved.some((saved) => saved.name.normalize('NFC').toLowerCase() === key) ?? false;
    return { type: 'save', name: name.value, replace };
  }, () => name.value.trim(), 'button primary');

  const element = el('section', { className: 'maps-section', attrs: { 'aria-label': 'Maps' } },
    current,
    result,
    el('h4', { text: 'Save this map' }),
    el('p', { className: 'muted small', text: 'A map is the land and everything built on it. Villagers are not part of it: they stay when you switch maps.' }),
    name,
    el('div', { className: 'maps-actions' }, save),
    baseHeading,
    baseList,
    el('h4', { text: 'Saved maps' }),
    none,
    list,
    el('div', { className: 'maps-actions' }, action('Import a map from a file…', () => ({ type: 'import' }))),
    el('h4', { text: 'Start again' }),
    el('p', { className: 'muted small', text: 'Both keep your villagers and save a copy of the current map first.' }),
    seed,
    el('div', { className: 'maps-actions' },
      action('New random environment', () => ({ type: 'generate', seed: seed.value }), undefined, 'button danger'),
      action('Wipe buildings and roads', () => ({ type: 'wipe' }), undefined, 'button danger'),
    ),
  );
  busy = true;
  void bridge.getMaps().then(show).catch(() => {
    result.textContent = 'The map library could not be read.';
  }).finally(() => { busy = false; });
  return { id: 'maps', title: 'Maps', element };
}
