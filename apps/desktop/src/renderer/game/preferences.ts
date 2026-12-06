import { PERFORMANCE_CHOICES, type PerformanceChoice } from './performance.js';

const KEY = 'agent-village.performance';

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
