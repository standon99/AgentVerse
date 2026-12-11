import type { ClaudeCodeSessionItem, ExportConversationItem, ImportWorkspace } from '@agentverse/protocol';

/** The most rows the import list shows at once; searching finds the rest. */
export const MAX_IMPORT_ROWS = 200;
/** How many of a conversation's most recent messages a villager's chat receives. */
export const IMPORTED_MESSAGES = 300;

/** One row of the import list, everything it shows worked out from a listed item. */
export interface ImportRow {
  readonly id: string;
  readonly title: string;
  /** The project's folder name for a session; empty for an export conversation. */
  readonly project: string;
  /** Shown as a tooltip: the project's full path, or the title. */
  readonly tooltip: string;
  /** "3 hours ago · 12 messages". */
  readonly details: string;
  readonly alreadyHere: boolean;
}

export interface ImportRows {
  readonly rows: readonly ImportRow[];
  /** A line under the list when not everything is shown, or when nothing matches; undefined otherwise. */
  readonly note: string | undefined;
}

/** The sessions that match the search, newest first, as rows. */
export function sessionRows(sessions: readonly ClaudeCodeSessionItem[], query: string, now: number, total = sessions.length, folder?: string): ImportRows {
  const matching = sessions.filter((session) => matches(query, session.projectName, session.projectPath, session.title));
  const rows = matching.slice(0, MAX_IMPORT_ROWS).map((session) => ({
    id: session.sessionId,
    title: session.title,
    project: session.projectName,
    tooltip: session.projectPath,
    details: `${relativeTime(session.lastActiveAt, now)} · ${messageCountLabel(session.messageCount, session.partial)}`,
    alreadyHere: session.alreadyHere,
  }));
  const none = folder === undefined ? 'No Claude Code sessions were found on this computer.' : `No Claude Code sessions were found on this computer. Looked in ${folder}.`;
  const empty = query.trim() === '' ? none : 'No session matches the search.';
  const capped = total > sessions.length && query.trim() === '' ? `Showing the ${sessions.length} most recent of ${total} sessions.` : undefined;
  return { rows, note: rows.length === 0 ? empty : capped ?? shownNote(rows.length, matching.length) };
}

/**
 * The words above the list of Claude Code sessions: how many were found on this computer and
 * where, and that other computers' sessions and claude.ai chats are not in this folder.
 */
export function sessionsIntro(shown: number, total: number, folder: string): string {
  const found = total === 0
    ? `Found no Claude Code sessions on this computer, in ${folder}.`
    : `Found ${total === 1 ? '1 Claude Code session' : `${total} Claude Code sessions`} on this computer, in ${folder}${total > shown ? `; showing ${shown} of ${total}, the most recent` : ''}.`;
  return `${found} Sessions from other computers (even ones you followed with Remote Control) and chats from claude.ai are not saved in this folder; for claude.ai chats, use the "claude.ai export" tab.`;
}

/** The export's conversations that match the search, newest first, as rows. */
export function conversationRows(conversations: readonly ExportConversationItem[], query: string, now: number): ImportRows {
  const matching = conversations.filter((conversation) => matches(query, conversation.title));
  const rows = matching.slice(0, MAX_IMPORT_ROWS).map((conversation) => ({
    id: conversation.conversationId,
    title: conversation.title,
    project: '',
    tooltip: conversation.title,
    details: `${relativeTime(conversation.lastActiveAt, now)} · ${messageCountLabel(conversation.messageCount, false)}`,
    alreadyHere: conversation.alreadyHere,
  }));
  const empty = query.trim() === '' ? 'This export has no conversations with messages.' : 'No conversation matches the search.';
  return { rows, note: rows.length === 0 ? empty : shownNote(rows.length, matching.length) };
}

function shownNote(shown: number, matching: number): string | undefined {
  return shown < matching ? `Showing ${shown} of ${matching}. Search to find the others.` : undefined;
}

/** Every word of the query appears in one of the fields, ignoring case. An empty query matches everything. */
export function matches(query: string, ...fields: readonly string[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== '');
  const haystack = fields.join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** "1 message", "12 messages", or "at least 40 messages" when only the start of a large transcript was read. */
export function messageCountLabel(count: number, partial: boolean): string {
  const counted = count === 1 ? '1 message' : `${count} messages`;
  return partial ? `at least ${counted}` : counted;
}

/** When something last happened, in words: "just now", "5 minutes ago", "yesterday", or a date. */
export function relativeTime(iso: string, now: number): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return 'at an unknown time';
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** One answer to "where the villager works". */
export interface WorkspaceChoice {
  readonly id: ImportWorkspace;
  readonly label: string;
  readonly detail: string;
  /** Why it cannot be chosen, or undefined when it can. */
  readonly refusal: string | undefined;
}

/** What the confirmation says before a session moves in, and the one decision it asks for. */
export interface SessionConfirmation {
  readonly summary: string;
  readonly choices: readonly WorkspaceChoice[];
  /** The session's own folder when it can be used, which is the only way to truly continue it. */
  readonly preselected: ImportWorkspace;
}

export function sessionConfirmation(session: ClaudeCodeSessionItem): SessionConfirmation {
  const shown = Math.min(session.messageCount, IMPORTED_MESSAGES);
  const choices: WorkspaceChoice[] = [
    {
      id: 'session-folder',
      label: "In the session's own project folder",
      detail: `Continues this session. The villager works in the real folder ${session.projectPath} and can change files there. Its trust level starts at "ask always", so it asks before every change, command and network call.`,
      refusal: session.ownFolderRefusal,
    },
    {
      id: 'village',
      label: 'In its own village workspace',
      detail: 'Starts a new conversation in a folder of its own. The old session is not continued; its recent exchanges go along with the first prompt.',
      refusal: undefined,
    },
  ];
  return {
    summary: `A new villager moves in on Claude, its chat showing the last ${messageCountLabel(shown, session.partial)} of "${session.title}". Where should it work?`,
    choices,
    preselected: session.ownFolderRefusal === undefined ? 'session-folder' : 'village',
  };
}

export function conversationConfirmation(conversation: ExportConversationItem): string {
  const shown = Math.min(conversation.messageCount, IMPORTED_MESSAGES);
  return `A new villager moves in on Claude and works in its own village workspace. Its chat shows the last ${messageCountLabel(shown, false)} of "${conversation.title}", and its first prompt carries the recent exchanges. Nothing changes on claude.ai.`;
}
