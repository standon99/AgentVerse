import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import { el } from './dom.js';

/** A tiny hammer, one character per pixel; '.' is transparent. */
const ICON = [
  '.kkkkkkk..',
  'kLLLLLLLk.',
  'kLhhhhLLk.',
  'kkkkWWkkk.',
  '...kWWk...',
  '...kWWk...',
  '...kWWk...',
  '...kWWk...',
  '...kWDk...',
  '...kkkk...',
];
const ICON_COLOURS: Readonly<Record<string, string>> = { k: '--c-ink', L: '--c-slot-hi', h: '--c-paper-lo', W: '--c-wood-hi', D: '--c-wood' };
const ICON_SCALE = 2;

/** The always-visible way into the map editor, beside the Town hall button, with its shortcut on it. */
export class EditorButton {
  readonly element: HTMLButtonElement;

  constructor(layer: HTMLElement, commands: CommandRegistry<VillageCommands>) {
    this.element = el(
      'button',
      { className: 'button editor-button', attrs: { type: 'button', title: 'Map editor: place, move and remove things (B)', 'aria-keyshortcuts': 'B', 'aria-pressed': 'false' } },
      drawIcon(getComputedStyle(document.documentElement)),
      el('span', { text: 'Build' }),
      el('kbd', { text: 'B' }),
    );
    this.element.addEventListener('click', () => commands.execute('editor.toggle', {}));
    layer.append(this.element);
  }

  /** Shows the button pressed while the pane is open. */
  setOpen(open: boolean): void {
    this.element.classList.toggle('is-pressed', open);
    this.element.setAttribute('aria-pressed', String(open));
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
