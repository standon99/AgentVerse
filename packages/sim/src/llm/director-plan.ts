import type { Intent, IntentTarget } from '../actions/action-types.js';
import type { PlaceRef, PlacementRequest } from '../building/placement-planner.js';

/**
 * Reads a director reply shaped like `ActionDescription.intentSchema` into intents with source
 * `director`. Tolerant of what models do (a bare array, a JSON string); every item it cannot read
 * becomes an error line instead of an exception, so one bad item never sinks the rest.
 */
export function parseDirectorPlan(plan: unknown): { intents: Intent[]; placements: PlacementRequest[]; errors: string[] } {
  const intents: Intent[] = [];
  const placements: PlacementRequest[] = [];
  const errors: string[] = [];
  let value = plan;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return { intents, placements, errors: ['the reply is not valid JSON'] };
    }
  }
  // A plan may hold only placements; intents are then simply none.
  const list = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value['intents']) ? value['intents'] : isRecord(value) && Array.isArray(value['placements']) ? [] : null;
  if (list === null) return { intents, placements, errors: ['expected {"intents": [...]}'] };
  const places = isRecord(value) && Array.isArray(value['placements']) ? (value['placements'] as unknown[]) : [];
  places.forEach((item: unknown, i: number) => {
    const p = readPlacement(item);
    if (typeof p === 'string') errors.push(`placement ${i}: ${p}`);
    else placements.push(p);
  });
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
  return { intents, placements, errors };
}

function readPlacement(raw: unknown): PlacementRequest | string {
  if (!isRecord(raw) || typeof raw['place'] !== 'string') return 'needs a string "place"';
  const base = { placeable: raw['place'], source: 'director' as const };
  if (typeof raw['near'] === 'string') return { ...base, near: raw['near'] };
  const at = readPoint(raw['at']);
  if (at !== null) return { ...base, at };
  if (typeof raw['around'] === 'string') return { ...base, around: raw['around'] };
  const from = readRef(raw['from']);
  const to = readRef(raw['to']);
  if (from !== null && to !== null) return { ...base, from, to };
  return 'say where with "near", "at", "from" and "to", or "around"';
}

function readRef(v: unknown): PlaceRef | null {
  return typeof v === 'string' ? v : readPoint(v);
}

function readPoint(v: unknown): { x: number; y: number } | null {
  return isRecord(v) && typeof v['x'] === 'number' && typeof v['y'] === 'number' ? { x: v['x'], y: v['y'] } : null;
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
