/**
 * Importing conversations from elsewhere as villagers: Claude Code sessions on this computer and
 * conversations from a claude.ai data export. The view only ever sees listings; it asks to import
 * an item by the id a listing gave it, and the main process looks that id up again itself.
 */

/** Where an imported villager's conversation came from. Saved on its profile so it is never imported twice. */
export interface ImportOrigin {
  readonly source: 'claude-code' | 'claude-ai';
  /** The Claude Code session id, or the claude.ai conversation id. */
  readonly id: string;
}

/** One Claude Code session as the import list shows it. */
export interface ClaudeCodeSessionItem {
  readonly sessionId: string;
  /** The project folder's name, for the list. */
  readonly projectName: string;
  /** The project folder's full path (the session's working directory), for the tooltip. */
  readonly projectPath: string;
  readonly title: string;
  /** ISO 8601: when the transcript was last written. */
  readonly lastActiveAt: string;
  /** User prompts and text replies, as the journal would hold them. */
  readonly messageCount: number;
  /** True for a very large transcript of which only the first lines were read: the count is a lower bound. */
  readonly partial: boolean;
  /** A villager, living or archived, already holds this session. */
  readonly alreadyHere: boolean;
  /** Why the villager cannot work in the session's own folder, or undefined when it can. */
  readonly ownFolderRefusal?: string;
}

export type ClaudeCodeListing =
  | {
      readonly ok: true;
      /** Newest first, at most `MAX_LISTED_SESSIONS`. */
      readonly sessions: readonly ClaudeCodeSessionItem[];
      /** How many sessions were found in all, before the cap. */
      readonly total: number;
      /** The Claude Code folder on this computer that was looked through, for the words above the list. */
      readonly folder: string;
    }
  | { readonly ok: false; readonly reason: string };

/** The most Claude Code sessions one listing returns. */
export const MAX_LISTED_SESSIONS = 200;

/** One conversation from a claude.ai export as the import list shows it. */
export interface ExportConversationItem {
  readonly conversationId: string;
  readonly title: string;
  /** ISO 8601. */
  readonly lastActiveAt: string;
  readonly messageCount: number;
  readonly alreadyHere: boolean;
}

export type ExportListing =
  | {
      readonly ok: true;
      /** The chosen file's name, without its folder. */
      readonly fileName: string;
      /** Newest first. Conversations without a single message are left out. */
      readonly conversations: readonly ExportConversationItem[];
      /** How many conversations were left out for having no messages. */
      readonly emptySkipped: number;
    }
  | { readonly ok: false; readonly reason: string }
  /** The user closed the file dialog without choosing. */
  | { readonly ok: false; readonly cancelled: true };

/** Where a villager made from a Claude Code session works. */
export type ImportWorkspace = 'session-folder' | 'village';

export type ImportRequest =
  | { readonly source: 'claude-code'; readonly sessionId: string; readonly workspace: ImportWorkspace }
  | { readonly source: 'claude-ai'; readonly conversationId: string };

/** The town hall's import view's door. Nothing here reads or needs an API key. */
export interface ImportBridge {
  /** Claude Code sessions saved on this computer, newest first. */
  listClaudeCodeSessions(): Promise<ClaudeCodeListing>;
  /** Asks the user for a claude.ai export's `conversations.json` with the system's file dialog, then lists it. */
  /** Drops the selection when leaving the import view. */
  clearClaudeExport(): Promise<void>;
  pickClaudeExport(): Promise<ExportListing>;
  /** Makes a villager from one listed item. Ids not in the latest listing are refused. */
  importChat(request: ImportRequest): Promise<ImportReply>;
}

/** Same shape as adding a villager in the register. */
export type ImportReply = { readonly ok: true; readonly villagerId: string; readonly summary: string } | { readonly ok: false; readonly reason: string };

/** Claude Code session ids are UUIDs; the import accepts nothing else. */
export const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
