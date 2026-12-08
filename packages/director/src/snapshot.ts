import type { Instruction } from './events.js';
import type { DirectorSettings } from './settings.js';
import type { MeterState } from './usage/usage-meter.js';

/** Saved director settings, instructions and usage that can be restored with a village. */
export interface DirectorSnapshot {
  /** Identifies the snapshot as director data. */
  readonly format: typeof SNAPSHOT_FORMAT;
  /** Selects the saved data layout. */
  readonly version: 1;
  /** Remembers whether play was enabled when saved. */
  readonly playing: boolean;
  /** Stores the theme included in model requests. */
  readonly theme: string;
  /** Stores the director's scheduling and usage settings. */
  readonly settings: DirectorSettings;
  /** Stores standing instructions and their progress. */
  readonly instructions: readonly Instruction[];
  /** Keeps new instruction IDs distinct from saved IDs. */
  readonly nextInstruction: number;
  /** Carries usage and call history across saves. */
  readonly meter: MeterState;
}

/** Identifies saved director data before checking its version. */
export const SNAPSHOT_FORMAT = 'agent-village-director';

/** Checks the format, version and required fields, returning an error message for invalid input. */
export function readSnapshot(raw: unknown): DirectorSnapshot | string {
  if (!isRecord(raw)) return 'not an object';
  if (raw['format'] !== SNAPSHOT_FORMAT) return 'not a director snapshot';
  if (raw['version'] !== 1) return `unsupported version ${String(raw['version'])}`;
  if (typeof raw['playing'] !== 'boolean' || typeof raw['theme'] !== 'string' || typeof raw['nextInstruction'] !== 'number') return 'missing fields';
  if (!isRecord(raw['settings']) || !isRecord(raw['meter']) || !Array.isArray(raw['instructions'])) return 'missing fields';
  for (const i of raw['instructions']) {
    if (!isRecord(i) || typeof i['id'] !== 'string' || typeof i['text'] !== 'string' || typeof i['createdAt'] !== 'number' || !isRecord(i['progress'])) return 'a bad instruction';
  }
  const m = raw['meter'];
  if (typeof m['calls'] !== 'number' || !isRecord(m['usage']) || typeof m['costUsd'] !== 'number' || typeof m['day'] !== 'string' || !Array.isArray(m['recentCalls'])) return 'a bad usage meter';
  return raw as unknown as DirectorSnapshot;
}

/** Checks whether a value can hold named snapshot fields. */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
