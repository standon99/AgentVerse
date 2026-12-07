import type { DayPhaseName, GameMode, TimeOfDayChoice, WeatherChoice, WeatherName } from '@agentverse/protocol';
import type { ContextMenu } from './context-menu.js';
import { el } from './dom.js';
import { skyDescription, skyIcon, skyMenuGroups, type SkyIcon } from './sky-format.js';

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
/** Space between the button and the menu below it, in pixels. */
const MENU_GAP = 4;

/** What the indicator needs to offer the sky menu; without it the button does nothing. */
export interface SkyMenuOptions {
  readonly menu: ContextMenu;
  /** The layer the menu is drawn in, to place it under the button. */
  readonly layer: HTMLElement;
  /** Asks for a weather to be held, or for the world's own weather again. */
  choose(choice: WeatherChoice): void;
  chooseTimeOfDay(choice: TimeOfDayChoice): void;
}

/**
 * A tiny pixel icon beside the corner buttons that says why the screen looks as it does: it shows
 * the weather (or the sun or moon when clear), and its tooltip names the weather and the time of
 * day. It is a button: pressing it opens a menu to choose the weather and time of day.
 */
export class SkyIndicator {
  readonly element: HTMLButtonElement;
  private readonly canvas: HTMLCanvasElement;
  private shown = '';
  private weather: WeatherName = 'clear';
  private held = false;
  private menuIsMine = false;
  private phase: DayPhaseName = 'day';
  private timeHeld = false;
  private mode: GameMode = 'survival';

  constructor(layer: HTMLElement, private readonly options?: SkyMenuOptions) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 9 * ICON_SCALE;
    this.canvas.height = 9 * ICON_SCALE;
    this.canvas.setAttribute('aria-hidden', 'true');
    this.element = el('button', { className: 'sky-indicator', attrs: { type: 'button', 'aria-haspopup': 'menu' } }, this.canvas);
    layer.append(this.element);
    if (options) {
      this.element.addEventListener('click', () => this.toggleMenu(options));
      // Escape and a press anywhere else close the menu. Escape is swallowed so it does not also
      // put away whatever the map editor has chosen.
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && options.menu.isOpen) {
          event.stopPropagation();
          options.menu.close();
        }
      }, true);
      document.addEventListener('pointerdown', (event) => {
        if (options.menu.isOpen && event.target instanceof Node && !this.element.contains(event.target) && !options.layer.querySelector('.context-menu')?.contains(event.target)) {
          options.menu.close();
        }
      }, true);
    }
  }

  private toggleMenu(options: SkyMenuOptions): void {
    // The menu is shared with the villager menus: a press here closes it only when this is its menu.
    if (options.menu.isOpen && this.menuIsMine) {
      options.menu.close();
      return;
    }
    this.menuIsMine = true;
    const button = this.element.getBoundingClientRect();
    const layer = options.layer.getBoundingClientRect();
    const [weather, time] = skyMenuGroups(this.weather, this.held, this.phase, this.timeHeld, this.mode);
    const items = [
      ...weather.entries.map((entry, index) => ({
        label: entry.label,
        enabled: weather.reason === null,
        checked: entry.marked,
        ...(index === 0 ? { headingBefore: { title: weather.title, note: weather.reason } } : {}),
        run: () => options.choose(entry.choice),
      })),
      ...time.entries.map((entry, index) => ({
        label: entry.label,
        enabled: time.reason === null,
        checked: entry.marked,
        ...(index === 0 ? { headingBefore: { title: time.title, note: time.reason }, separatorBefore: true } : {}),
        run: () => options.chooseTimeOfDay(entry.choice),
      })),
    ];
    options.menu.open({ x: button.left - layer.left, y: button.bottom - layer.top + MENU_GAP }, items);
  }

  setMode(mode: GameMode): void {
    this.mode = mode;
  }

  /** Shows the weather and time of day; nothing is redrawn when they have not changed. */
  set(weather: WeatherName, phase: DayPhaseName, held = false, timeHeld = false): void {
    this.weather = weather;
    this.held = held;
    this.phase = phase;
    this.timeHeld = timeHeld;
    const key = `${weather}|${phase}|${held}|${timeHeld}`;
    if (key === this.shown) return;
    this.shown = key;
    const text = skyDescription(weather, phase, held, timeHeld);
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
