import type { DayPhaseName, WeatherName } from '@agent-village/protocol';
import type { World } from '@agent-village/sim';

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

/** An hour in the middle of each phase, for setting the clock to it. */
const PHASE_HOUR: Readonly<Record<DayPhaseName, number>> = { dawn: 6, day: 12, dusk: 20, night: 23 };

/** The phase an in-world hour falls in (the simulation's own boundaries: 5, 7, 19 and 21). */
export function phaseOfHour(hour: number): DayPhaseName {
  if (hour < 5 || hour >= 21) return 'night';
  if (hour < 7) return 'dawn';
  if (hour < 19) return 'day';
  return 'dusk';
}

/** How many in-world hours to let pass to get from `hour` into the middle of `phase`; none if already in it. */
export function hoursUntil(hour: number, phase: DayPhaseName): number {
  if (phaseOfHour(hour) === phase) return 0;
  return (((PHASE_HOUR[phase] - hour) % 24) + 24) % 24;
}

/** Weather set this way lasts this long, in simulated milliseconds, so it is still there when looked at. */
const WEATHER_HOLD_MS = 6 * 60 * 60_000;

/** Moves a new world's clock and weather as the preview's address asked. The time of day moves first: stepping can change the weather. */
export function applyPreviewSky(world: World, sky: PreviewSky): void {
  if (sky.time) {
    const { timeMs, dayLengthMs, startHour } = world.snapshot().clock;
    const hour = (startHour + (timeMs / dayLengthMs) * 24) % 24;
    const hours = hoursUntil(hour, sky.time);
    if (hours > 0) world.step((hours / 24) * dayLengthMs);
  }
  if (sky.weather) world.setWeather(sky.weather, WEATHER_HOLD_MS);
}
