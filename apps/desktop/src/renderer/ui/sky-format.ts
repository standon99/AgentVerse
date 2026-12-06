import type { DayPhaseName, WeatherChoice, WeatherName } from '@agent-village/protocol';

const WEATHER_TEXT: Readonly<Record<WeatherName, string>> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', storm: 'Storm', fog: 'Fog' };
const PHASE_TEXT: Readonly<Record<DayPhaseName, string>> = { dawn: 'at dawn', day: 'in daytime', dusk: 'at dusk', night: 'at night' };

/** What the corner indicator's tooltip says: "Rain at night", with "(held)" while the user holds the weather. */
export function skyDescription(weather: WeatherName, phase: DayPhaseName, held = false): string {
  return `${WEATHER_TEXT[weather]} ${PHASE_TEXT[phase]}${held ? ' (held)' : ''}`;
}

export type SkyIcon = 'sun' | 'moon' | 'dawn' | 'dusk' | 'cloudy' | 'rain' | 'storm' | 'fog';

/** Clear skies show the time of day; any other weather shows itself. */
export function skyIcon(weather: WeatherName, phase: DayPhaseName): SkyIcon {
  if (weather !== 'clear') return weather;
  return phase === 'day' ? 'sun' : phase === 'night' ? 'moon' : phase;
}

/** One line of the sky menu: what choosing it asks for, and whether it is the current choice. */
export interface SkyMenuEntry {
  readonly choice: WeatherChoice;
  readonly label: string;
  readonly marked: boolean;
}

/** The choices in menu order: the world's own weather first, then each weather to hold. */
const SKY_CHOICES: readonly WeatherChoice[] = ['automatic', 'clear', 'cloudy', 'rain', 'storm', 'fog'];

/**
 * The sky menu's entries. While the weather is held the held weather is the marked one; otherwise
 * "Automatic" is, whatever the sky happens to show.
 */
export function skyMenuEntries(weather: WeatherName, held: boolean): SkyMenuEntry[] {
  return SKY_CHOICES.map((choice) => ({
    choice,
    label: choice === 'automatic' ? 'Automatic' : WEATHER_TEXT[choice],
    marked: held ? choice === weather : choice === 'automatic',
  }));
}
