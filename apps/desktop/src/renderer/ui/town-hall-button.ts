import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import { el } from './dom.js';

/** A tiny town hall, one character per pixel; '.' is transparent. */
const ICON = [
  '....kk....',
  '...kRRk...',
  '..kRRRRk..',
  '.kRRRRRRk.',
  'kkkkkkkkkk',
  '.kWWWWWWk.',
  '.kWDDWGWk.',
  '.kWDDWWWk.',
  '.kWDDWWWk.',
  '.kkkkkkkk.',
];
const ICON_COLOURS: Readonly<Record<string, string>> = { k: '--c-ink', R: '--c-danger', W: '--c-paper-hi', D: '--c-wood', G: '--c-gold' };
const ICON_SCALE = 2;

/**
 * The always-visible way into the orchestrator panel, in the top-left corner, with its keyboard
 * shortcut on it. It runs the same command as the shortcut.
 */
export class TownHallButton {
  readonly element: HTMLButtonElement;

  constructor(layer: HTMLElement, commands: CommandRegistry<VillageCommands>) {
    this.element = el(
      'button',
      { className: 'button town-hall-button', attrs: { type: 'button', title: 'Town hall: give the village instructions (T)', 'aria-keyshortcuts': 'T' } },
      drawIcon(getComputedStyle(document.documentElement)),
      el('span', { text: 'Town hall' }),
      el('kbd', { text: 'T' }),
    );
    this.element.addEventListener('click', () => commands.execute('director.toggle', {}));
    layer.append(this.element);
  }
}

function drawIcon(style: CSSStyleDeclaration): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = (ICON[0]?.length ?? 0) * ICON_SCALE;
  canvas.height = ICON.length * ICON_SCALE;
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('2d');
  if (context) {
    ICON.forEach((row, y) =>
      [...row].forEach((char, x) => {
        const variable = ICON_COLOURS[char];
        if (!variable) return;
        context.fillStyle = style.getPropertyValue(variable).trim();
        context.fillRect(x * ICON_SCALE, y * ICON_SCALE, ICON_SCALE, ICON_SCALE);
      }),
    );
  }
  return canvas;
}
