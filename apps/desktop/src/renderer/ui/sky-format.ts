import type { DayPhaseName, GameMode, TimeOfDayChoice, WeatherChoice, WeatherName } from '@agentverse/protocol';
import { weatherLockReason } from './mode-button.js';

const WEATHER_TEXT: Readonly<Record<WeatherName, string>> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', storm: 'Storm', fog: 'Fog' };

const TIME_OF_DAY_TEXT: Readonly<Record<TimeOfDayChoice, string>> = {
  automatic: 'Automatic', dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night',
};
const TIME_OF_DAY_CHOICES: readonly TimeOfDayChoice[] = ['automatic', 'dawn', 'day', 'dusk', 'night'];

const PHASE_TEXT: Readonly<Record<DayPhaseName, string>> = { dawn: 'at dawn', day: 'in daytime', dusk: 'at dusk', night: 'at night' };

/** What the corner indicator's tooltip says: "Rain at night", with "(held)" while the user holds the weather. */
export function skyDescription(weather: WeatherName, phase: DayPhaseName, held = false, timeHeld = false): string {
  if (timeHeld) return `${TIME_OF_DAY_TEXT[phase]} (held), ${WEATHER_TEXT[weather].toLowerCase()}${held ? ' (held)' : ''}`;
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

export function skyMenuGroups(weather: WeatherName, weatherHeld: boolean, phase: DayPhaseName, timeHeld: boolean, mode: GameMode) {
  return [
    { title: 'Weather', reason: weatherLockReason(mode), entries: skyMenuEntries(weather, weatherHeld) },
    {
      title: 'Time of day',
      reason: mode === 'survival' ? 'In Survival the day passes by itself. Switch to Creative to choose it.' : null,
      entries: TIME_OF_DAY_CHOICES.map((choice) => ({
        choice,
        label: TIME_OF_DAY_TEXT[choice],
        marked: choice === (timeHeld ? phase : 'automatic'),
      })),
    },
  ] as const;
}
