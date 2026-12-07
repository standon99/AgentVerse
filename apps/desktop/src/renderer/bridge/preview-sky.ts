import type { DayPhaseName, WeatherName } from '@agentverse/protocol';
import type { World } from '@agentverse/sim';

/** `?weather=` and `?time=` in the browser preview: set the simulated world's weather and clock at start. */
export interface PreviewSky {
  readonly weather?: WeatherName;
  readonly time?: DayPhaseName;
}

const WEATHERS: readonly WeatherName[] = ['clear', 'cloudy', 'rain', 'storm', 'fog'];
const PHASES: readonly DayPhaseName[] = ['dawn', 'day', 'dusk', 'night'];

export function parseSky(search: string): PreviewSky {
  const params = new URLSearchParams(search);
  const weather = params.get('weather');
  const time = params.get('time');
  return {
    ...(WEATHERS.includes(weather as WeatherName) ? { weather: weather as WeatherName } : {}),
    ...(PHASES.includes(time as DayPhaseName) ? { time: time as DayPhaseName } : {}),
  };
}

/** Weather set this way lasts this long, in simulated milliseconds, so it is still there when looked at. */
const WEATHER_HOLD_MS = 6 * 60 * 60_000;

/** Applies the preview's sky choices at startup. */
export function applyPreviewSky(world: World, sky: PreviewSky): void {
  if (sky.time) {
    world.setMode('creative');
    world.applyUserEdit({ type: 'setTimeOfDay', choice: sky.time });
  }
  if (sky.weather) world.setWeather(sky.weather, WEATHER_HOLD_MS);
}
