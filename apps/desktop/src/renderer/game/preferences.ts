import { PERFORMANCE_CHOICES, type PerformanceChoice } from './performance.js';

const KEY = 'agent-village.performance';
const SOUND_KEY = 'agent-village.sound';

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Stores the view's choice in the same way in Electron and browser preview. */
export function performancePreference(storage: PreferenceStorage) {
  return {
    load(): PerformanceChoice {
      const saved = storage.getItem(KEY);
      return PERFORMANCE_CHOICES.find((choice) => choice === saved) ?? 'automatic';
    },
    save(choice: PerformanceChoice): void {
      storage.setItem(KEY, choice);
    },
  };
}

/** Sound is on unless it was explicitly turned off. A corrupt value stays on. */
export function soundPreference(storage: PreferenceStorage) {
  return {
    load(): boolean {
      return storage.getItem(SOUND_KEY) !== 'off';
    },
    save(on: boolean): void {
      storage.setItem(SOUND_KEY, on ? 'on' : 'off');
    },
  };
}
