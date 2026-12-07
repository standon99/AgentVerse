import type { LibraryCommand } from '@agentverse/protocol';

/** Longer text is refused by the library anyway; this only bounds what crosses. */
const MAX_COMMAND_TEXT = 2000;
const MAX_ID = 200;

/** Rebuilds a library command from the view out of checked fields only. The library checks the text itself. */
export function toLibraryCommand(value: unknown): LibraryCommand {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('Expected a library command');
  const record = value as Record<string, unknown>;
  switch (record['type']) {
    case 'add': {
      const text = record['text'];
      if (typeof text !== 'string') throw new TypeError('Expected the text of a fact');
      return { type: 'add', text: text.slice(0, MAX_COMMAND_TEXT) };
    }
    case 'remove': {
      const id = record['id'];
      if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID) throw new TypeError('Expected a fact id');
      return { type: 'remove', id };
    }
    case 'clear':
      return { type: 'clear' };
    default:
      throw new TypeError('Expected a library command');
  }
}
