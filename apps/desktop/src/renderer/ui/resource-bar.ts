import type { GameMode, ResourceCounts } from '@agentverse/protocol';
import { el } from './dom.js';

/** Tiny logs and a stone, one character per pixel; '.' is transparent. */
const ICONS: Readonly<Record<'wood' | 'stone', readonly string[]>> = {
  wood: ['........', '.kkkkkk.', 'kDDDDDLk', 'kDDDDDLk', '.kkkkkk.', 'kDDDDDLk', 'kDDDDDLk', '.kkkkkk.'],
  stone: ['........', '...kkk..', '..kSSSk.', '.kSSHSSk', 'kSSSSSSk', 'kSsSSsSk', '.kssssk.', '..kkkk..'],
};
const COLOURS: Readonly<Record<string, string>> = { k: '--c-ink', D: '--c-wood', L: '--c-paper-lo', S: '--c-slot-hi', H: '--c-paper-hi', s: '--c-slot' };
const ICON_SCALE = 2;

/** One entry of the bar as it is shown. */
export interface ResourceEntry {
  readonly item: 'wood' | 'stone';
  readonly label: string;
  /** The count, or "∞" in creative. */
  readonly text: string;
}

/** What the bar shows: in survival the counts; in creative it is dimmed, with infinity instead of numbers. */
export function resourceBarModel(mode: GameMode, resources: ResourceCounts): { readonly dimmed: boolean; readonly title: string; readonly entries: readonly ResourceEntry[] } {
  const creative = mode === 'creative';
  const entries = (['wood', 'stone'] as const).map((item) => ({ item, label: item === 'wood' ? 'Wood' : 'Stone', text: creative ? '∞' : String(resources[item]) }));
  const title = creative
    ? 'Creative: everything is free.'
    : `The village has ${resources.wood} wood and ${resources.stone} stone, including loads carried by hand or in a cart.`;
  return { dimmed: creative, title, entries };
}

/** Wood and stone beside the corner buttons, each with a small pixel icon and its count. */
export class ResourceBar {
  readonly element: HTMLDivElement;
  private readonly counts = new Map<'wood' | 'stone', HTMLSpanElement>();
  private readonly stored: HTMLSpanElement;
  private shown = '';

  constructor(layer: HTMLElement) {
    const style = getComputedStyle(document.documentElement);
    this.element = el('div', { className: 'resource-bar', attrs: { role: 'status' } });
    for (const item of ['wood', 'stone'] as const) {
      const count = el('span', { className: 'resource-count' });
      this.counts.set(item, count);
      this.element.append(el('span', { className: 'resource', attrs: { 'aria-label': item } }, drawIcon(ICONS[item], style), el('span', { text: item === 'wood' ? 'Wood' : 'Stone' }), count));
    }
    this.stored = el('span');
    this.element.append(this.stored);
    layer.append(this.element);
  }

  set(mode: GameMode, resources: ResourceCounts): void {
    const model = resourceBarModel(mode, resources);
    const stock = Object.entries(resources.stored ?? {}).sort(([a], [b]) => a.localeCompare(b));
    const store = resources.stored === undefined ? '' : 'Stored ' + (stock.map(([item, count]) => `${count} ${item}`).join(', ') || '0');
    const key = `${model.dimmed}|${model.entries.map((e) => e.text).join('|')}|${store}`;
    if (key === this.shown) return;
    this.shown = key;
    this.stored.textContent = store;
    this.stored.hidden = store === '';
    this.element.classList.toggle('is-dim', model.dimmed);
    this.element.title = model.title;
    for (const entry of model.entries) {
      const count = this.counts.get(entry.item);
      if (!count) continue;
      count.textContent = entry.text;
      count.parentElement?.setAttribute('aria-label', `${entry.label}: ${entry.text === '∞' ? 'unlimited' : entry.text}`);
    }
  }
}

function drawIcon(rows: readonly string[], style: CSSStyleDeclaration): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = (rows[0]?.length ?? 0) * ICON_SCALE;
  canvas.height = rows.length * ICON_SCALE;
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('2d');
  if (context) {
    rows.forEach((row, y) =>
      [...row].forEach((char, x) => {
        const variable = COLOURS[char];
        if (!variable) return;
        context.fillStyle = style.getPropertyValue(variable).trim();
        context.fillRect(x * ICON_SCALE, y * ICON_SCALE, ICON_SCALE, ICON_SCALE);
      }),
    );
  }
  return canvas;
}
