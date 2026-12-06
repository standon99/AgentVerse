import type { Intent, IntentTarget } from '../actions/action-types.js';

/**
 * Reads a director reply shaped like `ActionDescription.intentSchema` into intents with source
 * `director`. Tolerant of what models do (a bare array, a JSON string); every item it cannot read
 * becomes an error line instead of an exception, so one bad item never sinks the rest.
 */
export function parseDirectorPlan(plan: unknown): { intents: Intent[]; errors: string[] } {
  const intents: Intent[] = [];
  const errors: string[] = [];
  let value = plan;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return { intents, errors: ['the reply is not valid JSON'] };
    }
  }
  const list = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value['intents']) ? value['intents'] : null;
  if (list === null) return { intents, errors: ['expected {"intents": [...]}'] };
  list.forEach((item: unknown, i: number) => {
    if (!isRecord(item) || typeof item['villager'] !== 'string' || typeof item['action'] !== 'string') {
      errors.push(`intent ${i}: needs string "villager" and "action"`);
      return;
    }
    const target = readTarget(item['target']);
    if (typeof target === 'string') {
      errors.push(`intent ${i}: ${target}`);
      return;
    }
    intents.push({ villagerId: item['villager'], actionId: item['action'], target, source: 'director' });
  });
  return { intents, errors };
}

function readTarget(raw: unknown): IntentTarget | string {
  if (raw === undefined || raw === null) return { type: 'none' };
  if (!isRecord(raw)) return 'target must be an object';
  if (typeof raw['landmark'] === 'string') return { type: 'landmark', landmarkId: raw['landmark'] };
  if (typeof raw['villager'] === 'string') return { type: 'villager', villagerId: raw['villager'] };
  if (typeof raw['feature'] === 'string') return { type: 'feature', featureId: raw['feature'] };
  if (typeof raw['x'] === 'number' && typeof raw['y'] === 'number') return { type: 'tile', x: raw['x'], y: raw['y'] };
  return 'target must have landmark, villager, feature, or x and y';
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
