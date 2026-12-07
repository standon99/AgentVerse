import { el } from './dom.js';

/** Speaker with waves, one character per pixel. '.' is empty. */
export const SPEAKER_ON = [
  '..s.......',
  '.ss..w....',
  'sss..w.w..',
  'ssswwwww..',
  'sss..w.w..',
  '.ss..w....',
  '..s.......',
  '..........',
];

/** The same speaker with a cross through the waves. */
export const SPEAKER_OFF = [
  '..s....x..',
  '.ss..w.x..',
  'sss..wxw..',
  'ssswwwxww.',
  'sss..wxw..',
  '.ss..w.x..',
  '..s....x..',
  '..........',
];

const COLOURS: Readonly<Record<string, string>> = { s: '--c-ink', w: '--c-ink', x: '--c-danger' };
const ICON_SCALE = 2;

/** What the button shows. Sound is pressed while it is on; with no Web Audio it stays off and disabled. */
export function soundFace(on: boolean, available: boolean): { pressed: boolean; title: 'Sound on' | 'Sound off'; disabled: boolean; icon: 'on' | 'off' } {
  if (!available || !on) return { pressed: false, title: 'Sound off', disabled: !available, icon: 'off' };
  return { pressed: true, title: 'Sound on', disabled: false, icon: 'on' };
}

export function soundIcon(on: boolean): readonly string[] {
  return on ? SPEAKER_ON : SPEAKER_OFF;
}

/**
 * Speaker in the top bar, the same button chrome as the performance gauge and a pixel icon
 * like the other corner icons. Pressed while sound is on. `M` runs the same toggle.
 */
export class SoundButton {
  readonly element: HTMLButtonElement;
  private readonly canvas: HTMLCanvasElement;
  private handler: (() => void) | undefined;
  private shown = '';

  constructor(layer: HTMLElement) {
    this.canvas = document.createElement('canvas');
    const width = (SPEAKER_ON[0]?.length ?? 0) * ICON_SCALE;
    this.canvas.width = width;
    this.canvas.height = SPEAKER_ON.length * ICON_SCALE;
    this.canvas.setAttribute('aria-hidden', 'true');
    this.element = el('button', {
      className: 'button sound-button',
      attrs: { type: 'button', 'aria-keyshortcuts': 'M' },
    }, this.canvas);
    this.element.addEventListener('click', () => {
      if (!this.element.disabled) this.handler?.();
    });
    layer.append(this.element);
    this.set(true, true);
  }

  onToggle(handler: () => void): void {
    this.handler = handler;
  }

  /** `available` false draws the muted icon and disables the button. */
  set(on: boolean, available = true): void {
    const face = soundFace(on, available);
    const key = `${face.icon}|${face.disabled}`;
    this.element.title = face.title;
    this.element.setAttribute('aria-label', face.title);
    this.element.setAttribute('aria-pressed', String(face.pressed));
    this.element.disabled = face.disabled;
    if (key === this.shown) return;
    this.shown = key;
    paint(this.canvas, soundIcon(face.icon === 'on'), getComputedStyle(document.documentElement));
  }
}

function paint(canvas: HTMLCanvasElement, rows: readonly string[], style: CSSStyleDeclaration): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  rows.forEach((row, y) => {
    [...row].forEach((char, x) => {
      const variable = COLOURS[char];
      if (!variable) return;
      context.fillStyle = style.getPropertyValue(variable).trim() || '#1c1915';
      context.fillRect(x * ICON_SCALE, y * ICON_SCALE, ICON_SCALE, ICON_SCALE);
    });
  });
}
