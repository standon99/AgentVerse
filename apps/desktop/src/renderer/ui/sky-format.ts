import type { DayPhaseName, WeatherName } from '@agent-village/protocol';

const WEATHER_TEXT: Readonly<Record<WeatherName, string>> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', storm: 'Storm', fog: 'Fog' };
const PHASE_TEXT: Readonly<Record<DayPhaseName, string>> = { dawn: 'at dawn', day: 'in daytime', dusk: 'at dusk', night: 'at night' };

/** What the corner indicator's tooltip says: "Rain at night". */
export function skyDescription(weather: WeatherName, phase: DayPhaseName): string {
  return `${WEATHER_TEXT[weather]} ${PHASE_TEXT[phase]}`;
}

export type SkyIcon = 'sun' | 'moon' | 'dawn' | 'dusk' | 'cloudy' | 'rain' | 'storm' | 'fog';

/** Clear skies show the time of day; any other weather shows itself. */
export function skyIcon(weather: WeatherName, phase: DayPhaseName): SkyIcon {
  if (weather !== 'clear') return weather;
  return phase === 'day' ? 'sun' : phase === 'night' ? 'moon' : phase;
}
