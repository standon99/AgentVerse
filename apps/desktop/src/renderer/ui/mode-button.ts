import type { GameMode } from '@agent-village/protocol';
import type { ContextMenu } from './context-menu.js';
import { el } from './dom.js';

const LABELS: Readonly<Record<GameMode, string>> = { survival: 'Survival', creative: 'Creative' };
const DESCRIPTIONS: Readonly<Record<GameMode, string>> = {
  survival: 'Villagers build with wood and stone they gather',
  creative: 'Place anything at once, free',
};

/** The two entries of the mode menu, the current one marked. */
export function modeMenuEntries(current: GameMode): { readonly mode: GameMode; readonly label: string; readonly description: string; readonly checked: boolean }[] {
  return (['survival', 'creative'] as const).map((mode) => ({ mode, label: LABELS[mode], description: DESCRIPTIONS[mode], checked: mode === current }));
}

/** Why the sky menu cannot choose the weather in this mode, or null when it can. */
export function weatherLockReason(mode: GameMode): string | null {
  return mode === 'survival' ? 'In Survival the weather changes by itself. Switch to Creative to choose it.' : null;
}

/** The button's words: the mode by name. */
export function modeLabel(mode: GameMode): string {
  return LABELS[mode];
}

/**
 * Shows the world's game mode by name beside the corner buttons; pressing it opens a two-entry
 * menu to switch, at once, between survival and creative.
 */
export class ModeButton {
  readonly element: HTMLButtonElement;
  private readonly label: HTMLSpanElement;
  private mode: GameMode = 'survival';

  constructor(
    private readonly layer: HTMLElement,
    private readonly menu: ContextMenu,
    private readonly choose: (mode: GameMode) => void,
  ) {
    this.label = el('span', { text: modeLabel(this.mode) });
    this.element = el('button', { className: 'button mode-button', attrs: { type: 'button', 'aria-haspopup': 'menu' } }, this.label);
    this.element.addEventListener('click', () => this.open());
    layer.append(this.element);
    this.set(this.mode);
  }

  set(mode: GameMode): void {
    this.mode = mode;
    this.label.textContent = modeLabel(mode);
    this.element.title = `Game mode: ${modeLabel(mode)}. ${DESCRIPTIONS[mode]}.`;
    this.element.setAttribute('aria-label', this.element.title);
  }

  private open(): void {
    const { left, bottom } = this.element.getBoundingClientRect();
    const bounds = this.layer.parentElement?.getBoundingClientRect();
    this.menu.open(
      { x: left - (bounds?.left ?? 0), y: bottom - (bounds?.top ?? 0) + 4 },
      modeMenuEntries(this.mode).map((entry) => ({
        label: entry.label,
        checked: entry.checked,
        enabled: true,
        description: document.createTextNode(entry.description),
        run: () => {
          this.choose(entry.mode);
          this.element.focus();
        },
      })),
      'Game mode',
    );
  }
}
