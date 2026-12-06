import type { DayPhaseName, WeatherName } from '@agent-village/protocol';
import { el } from './dom.js';
import { skyDescription, skyIcon, type SkyIcon } from './sky-format.js';

const SUN = ['....y....', '.y..y..y.', '..yYYYy..', '..YYYYY..', 'yyYYYYYyy', '..YYYYY..', '..yYYYy..', '.y..y..y.', '....y....'];
const MOON = ['..MMMM...', '.MMM.....', 'MMM......', 'MMM......', 'MMM......', 'MMMm.....', '.MMMm..mm', '..MMMMMMm', '....mmmm.'];
const HORIZON = ['....y....', '.y..y..y.', '..yYYYy..', '..YYYYY..', 'yyYYYYYyy', 'hhhhhhhhh', '.........', '.........', '.........'];
const CLOUD = ['.........', '...CC....', '..CCCC.C.', '.CCCCCCCC', 'CCCCCCCCC', 'ccccccccc'];
const pad = (rows: readonly string[]): string[] => [...rows, ...Array.from({ length: 9 - rows.length }, () => '.........')];

const MAPS: Readonly<Record<SkyIcon, readonly string[]>> = {
  sun: SUN,
  moon: MOON,
  dawn: HORIZON,
  dusk: HORIZON,
  cloudy: pad(CLOUD),
  rain: pad([...CLOUD, '..b..b..b', '.b..b..b.']),
  storm: pad([...CLOUD, '....YY...', '...YY....', '....Y....']),
  fog: pad([...CLOUD.slice(0, 3), 'fffffff..', '..fffffff', 'fffffff..', '..fffffff']),
};

/** Pixel colours as theme variables; dusk repaints the sun orange. */
const COLOURS: Readonly<Record<string, string>> = {
  y: '--c-gold',
  Y: '--c-gold-hi',
  M: '--c-paper-hi',
  m: '--c-paper-lo',
  h: '--c-slot-hi',
  C: '--c-paper-hi',
  c: '--c-paper-lo',
  b: '--c-rain',
  f: '--c-fog-band',
};
const DUSK_COLOURS: Readonly<Record<string, string>> = { ...COLOURS, y: '--c-danger', Y: '--c-danger-hi' };
const ICON_SCALE = 2;

/**
 * A tiny pixel icon beside the corner buttons that says why the screen looks as it does: it shows
 * the weather (or the sun or moon when clear), and its tooltip names the weather and the time of day.
 */
export class SkyIndicator {
  readonly element: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private shown = '';

  constructor(layer: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 9 * ICON_SCALE;
    this.canvas.height = 9 * ICON_SCALE;
    this.canvas.setAttribute('aria-hidden', 'true');
    this.element = el('span', { className: 'sky-indicator', attrs: { role: 'img' } }, this.canvas);
    layer.append(this.element);
  }

  /** Shows the weather and time of day; nothing is redrawn when they have not changed. */
  set(weather: WeatherName, phase: DayPhaseName): void {
    const key = `${weather}|${phase}`;
    if (key === this.shown) return;
    this.shown = key;
    const text = skyDescription(weather, phase);
    this.element.title = text;
    this.element.setAttribute('aria-label', text);
    const icon = skyIcon(weather, phase);
    const colours = icon === 'dusk' ? DUSK_COLOURS : COLOURS;
    const style = getComputedStyle(document.documentElement);
    const context = this.canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    MAPS[icon].forEach((row, y) =>
      [...row].forEach((char, x) => {
        const variable = colours[char];
        if (!variable) return;
        context.fillStyle = style.getPropertyValue(variable).trim() || '#ffffff';
        context.fillRect(x * ICON_SCALE, y * ICON_SCALE, ICON_SCALE, ICON_SCALE);
      }),
    );
  }
}
