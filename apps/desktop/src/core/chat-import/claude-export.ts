import { chatTitleFromPrompt } from '../chat-title.js';
import { isoTime, type ImportedMessage } from './imported-conversation.js';

/** One conversation from a claude.ai export, reduced to what the village uses. */
export interface ExportConversation {
  readonly id: string;
  readonly title: string;
  /** ISO 8601: the conversation's last update, or its newest message. */
  readonly lastActiveAt: string;
  /** Oldest first. */
  readonly messages: readonly ImportedMessage[];
}

export type ExportParse =
  | { readonly ok: true; readonly conversations: readonly ExportConversation[] }
  | { readonly ok: false; readonly reason: string };

/** Said when a file is not a claude.ai export this app understands. */
export const NOT_AN_EXPORT = 'This file is not a recognised claude.ai export. Choose the conversations.json file from the extracted export.';

/** Shown for a conversation with no name and no prompt to name it by. */
export const UNTITLED_CONVERSATION = 'Untitled conversation';

/**
 * Parses a claude.ai export's `conversations.json`. The format has no published schema, so this
 * is tolerant and checks only what it relies on: a JSON array of conversations, each an object
 * with a list of messages (`chat_messages`, or `messages`). A message's sender is `human` (or
 * `user`) or `assistant`; any other sender is ignored. Its text is the text parts of its
 * `content` list when it has any, otherwise its `text`. A conversation's name is `name` (or
 * `title`), otherwise its first prompt. Items that are not conversations are skipped; a file with
 * no conversation at all among a non-empty array is not an export.
 */
export function parseClaudeExport(text: string): ExportParse {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: NOT_AN_EXPORT };
  }
  if (!Array.isArray(value)) return { ok: false, reason: NOT_AN_EXPORT };
  const conversations: ExportConversation[] = [];
  const seen = new Set<string>();
  value.forEach((item, index) => {
    const conversation = toConversation(item, index);
    if (conversation === undefined || seen.has(conversation.id)) return;
    seen.add(conversation.id);
    conversations.push(conversation);
  });
  if (value.length > 0 && conversations.length === 0) return { ok: false, reason: NOT_AN_EXPORT };
  return { ok: true, conversations };
}

function toConversation(item: unknown, index: number): ExportConversation | undefined {
  const record = asRecord(item);
  if (record === undefined) return undefined;
  const list = Array.isArray(record['chat_messages']) ? record['chat_messages'] : Array.isArray(record['messages']) ? record['messages'] : undefined;
  if (list === undefined) return undefined;
  const created = isoTime(record['created_at']) ?? isoTime(record['created']);
  const updated = isoTime(record['updated_at']) ?? isoTime(record['updated']);
  const messages: ImportedMessage[] = [];
  let lastAt = created ?? updated ?? new Date(0).toISOString();
  for (const raw of list) {
    const message = toMessage(raw, lastAt);
    if (message === undefined) continue;
    lastAt = message.at;
    messages.push(message);
  }
  const id = stringOf(record['uuid']) ?? stringOf(record['id']) ?? `conversation-${index + 1}`;
  const name = stringOf(record['name']) ?? stringOf(record['title']);
  const firstPrompt = messages.find((message) => message.role === 'user')?.text;
  const title = (name === undefined ? undefined : chatTitleFromPrompt(name)) ?? (firstPrompt === undefined ? undefined : chatTitleFromPrompt(firstPrompt)) ?? UNTITLED_CONVERSATION;
  const newest = messages.at(-1)?.at;
  const lastActiveAt = [updated, newest, created].filter((time): time is string => time !== undefined).sort().at(-1) ?? lastAt;
  return { id, title, lastActiveAt, messages };
}

function toMessage(raw: unknown, previousAt: string): ImportedMessage | undefined {
  const record = asRecord(raw);
  if (record === undefined) return undefined;
  const sender = record['sender'] ?? record['role'];
  const role = sender === 'human' || sender === 'user' ? 'user' : sender === 'assistant' ? 'assistant' : undefined;
  if (role === undefined) return undefined;
  const parts = Array.isArray(record['content'])
    ? record['content'].flatMap((part) => {
        const block = asRecord(part);
        return block !== undefined && (block['type'] === undefined || block['type'] === 'text') && typeof block['text'] === 'string' ? [block['text']] : [];
      })
    : [];
  const fromParts = parts.join('\n\n').trim();
  const text = fromParts !== '' ? fromParts : (stringOf(record['text']) ?? '').trim();
  if (text === '') return undefined;
  return { role, text, at: isoTime(record['created_at']) ?? isoTime(record['timestamp']) ?? previousAt };
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
