import type { MapCommand } from '@agentverse/protocol';

function string(value: unknown): string {
  if (typeof value !== 'string' || value.length > 256) throw new Error('The map request has an invalid name, seed or ID.');
  return value;
}

/** Checks the arguments sent from the map settings. */
export function toMapCommand(raw: unknown): MapCommand {
  const input = raw as Record<string, unknown> | null;
  switch (input?.['type']) {
    case 'save':
      if (input['replace'] !== undefined && typeof input['replace'] !== 'boolean') break;
      return { type: 'save', name: string(input['name']), replace: input['replace'] === true };
    case 'load-base':
    case 'load':
    case 'delete':
    case 'export':
      return { type: input['type'], id: string(input['id']) };
    case 'rename':
      return { type: 'rename', id: string(input['id']), name: string(input['name']) };
    case 'generate':
      return input['seed'] === undefined ? { type: 'generate' } : { type: 'generate', seed: string(input['seed']) };
    case 'import':
    case 'wipe':
      return { type: input['type'] };
  }
  throw new Error('The map request is invalid.');
}
