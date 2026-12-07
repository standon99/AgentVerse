import { chatTitleFromPrompt } from '../chat-title.js';
import { isoTime, MAX_IMPORTED_ENTRIES, type ImportedMessage } from './imported-conversation.js';

/** Shown when a session has no summary, custom title or prompt to name it by. */
export const UNTITLED_SESSION = 'Untitled session';

/** What one pass over a Claude Code transcript found. */
export interface TranscriptContents {
  /** The working directory the session ran in, from the first line that names one. */
  readonly cwd: string | undefined;
  readonly title: string;
  /** User prompts and text replies in the whole part that was read. */
  readonly messageCount: number;
  /** The most recent messages, oldest first; at most the reader's limit. */
  readonly messages: readonly ImportedMessage[];
}

/**
 * Text Claude Code writes into user messages itself (slash commands and their output, reminders),
 * which the user did not type.
 */
const MACHINE_TEXT = /^\s*<(command-name|command-message|command-args|local-command-[a-z-]+|system-reminder|bash-(input|stdout|stderr)|user-memory-input)>/;
const INTERRUPTED = /^\[Request interrupted by user/;

/**
 * Reads a Claude Code session transcript (JSON lines) one line at a time, keeping only what the
 * village needs: the working directory, a title, and the user's prompts and the assistant's text
 * replies in order. Tool calls, tool results, thinking, helper-agent (sidechain) lines, meta lines
 * and anything it does not recognise are skipped, so a newer transcript format degrades to fewer
 * messages rather than an error. The text it reads is never logged.
 */
export class TranscriptReader {
  private cwd: string | undefined;
  private customTitle: string | undefined;
  private summary: string | undefined;
  private aiTitle: string | undefined;
  private firstPrompt: string | undefined;
  private count = 0;
  private readonly kept: { role: 'user' | 'assistant'; text: string; at: string; messageId: string | undefined }[] = [];
  private lastAt: string;

  /**
   * @param fallbackTime used for a message without a readable timestamp before any other has one.
   * @param limit how many of the most recent messages to keep; 0 counts without keeping any.
   */
  constructor(fallbackTime: string, private readonly limit = MAX_IMPORTED_ENTRIES) {
    this.lastAt = fallbackTime;
  }

  add(line: string): void {
    const record = parseLine(line);
    if (record === undefined) return;
    const type = record['type'];
    if (this.cwd === undefined && typeof record['cwd'] === 'string' && record['cwd'].trim() !== '') this.cwd = record['cwd'];
    if (type === 'summary' && typeof record['summary'] === 'string') this.summary ??= record['summary'];
    else if (type === 'custom-title' && typeof record['customTitle'] === 'string') this.customTitle = record['customTitle'];
    else if (type === 'ai-title' && typeof record['aiTitle'] === 'string') this.aiTitle = record['aiTitle'];
    else if (type === 'user' || type === 'assistant') this.addMessage(type, record);
  }

  result(): TranscriptContents {
    const named = [this.customTitle, this.summary, this.aiTitle, this.firstPrompt].map((text) => (text === undefined ? undefined : chatTitleFromPrompt(text)));
    return {
      cwd: this.cwd,
      title: named.find((title) => title !== undefined) ?? UNTITLED_SESSION,
      messageCount: this.count,
      messages: this.limit === 0 ? [] : this.kept.map(({ role, text, at }) => ({ role, text, at })),
    };
  }

  private addMessage(type: 'user' | 'assistant', record: Record<string, unknown>): void {
    if (record['isSidechain'] === true || record['isMeta'] === true || record['isCompactSummary'] === true || record['isApiErrorMessage'] === true) return;
    const message = asRecord(record['message']);
    if (message['role'] !== undefined && message['role'] !== type) return;
    const text = type === 'user' ? userText(message['content']) : assistantText(message['content']);
    if (text === '') return;
    const at = isoTime(record['timestamp']) ?? this.lastAt;
    this.lastAt = at;
    if (type === 'user' && this.firstPrompt === undefined) this.firstPrompt = text;

    // Claude Code writes one line per content block, so one reply can span several lines with the same message id.
    const messageId = typeof message['id'] === 'string' ? message['id'] : undefined;
    const previous = this.kept.at(-1);
    if (type === 'assistant' && previous?.role === 'assistant' && messageId !== undefined && previous.messageId === messageId) {
      previous.text = `${previous.text}\n\n${text}`;
      return;
    }
    this.count++;
    if (this.limit === 0) {
      // Counting only, but merging needs the last one.
      this.kept.splice(0, this.kept.length, { role: type, text: '', at, messageId });
      return;
    }
    this.kept.push({ role: type, text, at, messageId });
    if (this.kept.length > this.limit) this.kept.shift();
  }
}

/** A whole transcript at once; for tests and small inputs. */
export function readTranscript(lines: Iterable<string>, fallbackTime: string, limit = MAX_IMPORTED_ENTRIES): TranscriptContents {
  const reader = new TranscriptReader(fallbackTime, limit);
  for (const line of lines) reader.add(line);
  return reader.result();
}

function parseLine(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return undefined;
  try {
    const value: unknown = JSON.parse(trimmed);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** What the user typed: a plain string, or the text blocks of a content list. Tool results and images are not text. */
function userText(content: unknown): string {
  const parts = typeof content === 'string' ? [content] : textBlocks(content);
  return parts.filter((part) => !MACHINE_TEXT.test(part) && !INTERRUPTED.test(part.trim())).join('\n\n').trim();
}

/** The assistant's text blocks; thinking and tool calls are left out. */
function assistantText(content: unknown): string {
  return (typeof content === 'string' ? [content] : textBlocks(content)).join('\n\n').trim();
}

function textBlocks(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  return content.map(asRecord).flatMap((block) => (block['type'] === 'text' && typeof block['text'] === 'string' && block['text'].trim() !== '' ? [block['text']] : []));
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
