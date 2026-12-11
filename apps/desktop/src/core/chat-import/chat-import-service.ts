import type {
  ClaudeCodeListing,
  ClaudeCodeSessionItem,
  ExportListing,
  ImportBridge,
  ImportOrigin,
  ImportReply,
  ImportRequest,
  ProviderId,
  VillagerChangeReply,
} from '@agentverse/protocol';
import type { VillageController } from '../village-controller.js';
import type { ExportConversation } from './claude-export.js';
import { isKnown, type ImportedMessage } from './imported-conversation.js';

/** A Claude Code session as the main process found it, without what only the core knows (whether it is already here). */
export type FoundSession = Omit<ClaudeCodeSessionItem, 'alreadyHere'> & {
  /** The session's working directory, when the transcript names one. */
  readonly cwd: string | undefined;
};

export type FoundSessions = { readonly ok: true; readonly sessions: readonly FoundSession[]; readonly total: number; readonly folder: string } | { readonly ok: false; readonly reason: string };

/** Claude Code's saved sessions on this computer. In Electron this reads the user's Claude Code folder under strict rules. */
export interface ClaudeCodeSessions {
  list(): Promise<FoundSessions>;
  /** Reads one session from the latest listing again, with its most recent messages. Ids not in that listing are refused. */
  read(sessionId: string): Promise<{ readonly ok: true; readonly session: FoundSession; readonly messages: readonly ImportedMessage[] } | { readonly ok: false; readonly reason: string }>;
  /** Makes the session resumable by the village's own Claude Code, which keeps its sessions apart from the user's. */
  prepareResume(sessionId: string): Promise<void>;
}

export type PickedExport =
  | { readonly ok: true; readonly fileName: string; readonly conversations: readonly ExportConversation[]; readonly reread: () => Promise<ExportRead> }
  | { readonly ok: false; readonly reason: string }
  | { readonly ok: false; readonly cancelled: true };

/** The result of reading the selected export again for a single import. */
export type ExportRead =
  | { readonly ok: true; readonly conversations: readonly ExportConversation[] }
  | { readonly ok: false; readonly reason: string };

/** A claude.ai export the user chooses. In Electron this opens the system's file dialog. */
export interface ExportFiles {
  pick(): Promise<PickedExport>;
}

export interface ChatImportDeps {
  readonly controller: VillageController;
  /** The register's own "New villager": the same cap, naming and place in the world. */
  readonly addVillager: () => Promise<VillagerChangeReply>;
  /** Undefined where there is nothing to import from. */
  readonly claudeCode: ClaudeCodeSessions | undefined;
  readonly exports: ExportFiles | undefined;
  /** The agent imported villagers run on: Claude in the app, the simulated agent in the browser preview. */
  readonly provider: ProviderId;
}

/** The names imported notes and journal lines use for where a conversation came from. */
export const SOURCE_NAMES: Record<ImportOrigin['source'], string> = { 'claude-code': 'Claude Code', 'claude-ai': 'claude.ai' };

/**
 * Lists conversations from elsewhere and moves one into the village as a villager. A villager is
 * made through the register's own path, then given the conversation's history. Only ids from the
 * latest listing are accepted; whether an item is already here is decided from every villager,
 * living or archived.
 */
export class ChatImportService implements ImportBridge {
  /** The conversations of the export chosen last, by id. */
  private selected: { ids: ReadonlySet<string>; reread: () => Promise<ExportRead> } | undefined;
  private selectionVersion = 0;

  /** Releases the selection when the import view closes. */
  async clearClaudeExport(): Promise<void> {
    this.discardSelection();
  }

  private discardSelection(): void {
    this.selectionVersion++;
    this.selected = undefined;
  }
  /** Items being imported right now, so a double click cannot import one twice. */
  private readonly importing = new Set<string>();

  constructor(private readonly deps: ChatImportDeps) {}

  async listClaudeCodeSessions(): Promise<ClaudeCodeListing> {
    const source = this.deps.claudeCode;
    if (source === undefined) return { ok: false, reason: 'Claude Code sessions cannot be imported here.' };
    const found = await source.list();
    if (!found.ok) return found;
    const known = await this.deps.controller.knownImports();
    return {
      ok: true,
      total: found.total,
      folder: found.folder,
      sessions: found.sessions.map(({ cwd: _cwd, ...session }) => ({ ...session, alreadyHere: isKnown(known, { source: 'claude-code', id: session.sessionId }) })),
    };
  }

  async pickClaudeExport(): Promise<ExportListing> {
    const source = this.deps.exports;
    if (source === undefined) return { ok: false, reason: 'claude.ai exports cannot be imported here.' };
    this.discardSelection();
    const version = this.selectionVersion;
    const picked = await source.pick();
    if (version !== this.selectionVersion) return { ok: false, cancelled: true };
    if (!picked.ok) return picked;
    const known = await this.deps.controller.knownImports();
    if (version !== this.selectionVersion) return { ok: false, cancelled: true };
    const withMessages = picked.conversations.filter((conversation) => conversation.messages.length > 0);
    this.selected = { ids: new Set(withMessages.map(({ id }) => id)), reread: picked.reread };
    return {
      ok: true,
      fileName: picked.fileName,
      emptySkipped: picked.conversations.length - withMessages.length,
      conversations: withMessages
        .map((conversation) => ({
          conversationId: conversation.id,
          title: conversation.title,
          lastActiveAt: conversation.lastActiveAt,
          messageCount: conversation.messages.length,
          alreadyHere: isKnown(known, { source: 'claude-ai', id: conversation.id }),
        }))
        .sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt)),
    };
  }

  async importChat(request: ImportRequest): Promise<ImportReply> {
    const key = request.source === 'claude-code' ? `claude-code:${request.sessionId}` : `claude-ai:${request.conversationId}`;
    if (this.importing.has(key)) return { ok: false, reason: 'That conversation is already moving in.' };
    this.importing.add(key);
    try {
      return request.source === 'claude-code' ? await this.importSession(request.sessionId, request.workspace === 'session-folder') : await this.importConversation(request.conversationId);
    } finally {
      this.importing.delete(key);
    }
  }

  private async importSession(sessionId: string, inOwnFolder: boolean): Promise<ImportReply> {
    const source = this.deps.claudeCode;
    if (source === undefined) return { ok: false, reason: 'Claude Code sessions cannot be imported here.' };
    const read = await source.read(sessionId);
    if (!read.ok) return read;
    const { session, messages } = read;
    const origin: ImportOrigin = { source: 'claude-code', id: sessionId };
    if (isKnown(await this.deps.controller.knownImports(), origin)) return { ok: false, reason: 'This session already lives in the village.' };
    if (inOwnFolder) {
      if (session.ownFolderRefusal !== undefined) return { ok: false, reason: session.ownFolderRefusal };
      if (session.cwd === undefined) return { ok: false, reason: 'This session does not say which folder it worked in.' };
      try {
        await source.prepareResume(sessionId);
      } catch (error) {
        return { ok: false, reason: `The session could not be prepared to continue: ${describeError(error)}` };
      }
    }
    const added = await this.deps.addVillager();
    if (!added.ok) return added;
    const view = await this.deps.controller.moveInImported(added.villagerId, {
      title: session.title,
      messages,
      origin,
      sourceName: SOURCE_NAMES['claude-code'],
      provider: this.deps.provider,
      ...(inOwnFolder && session.cwd !== undefined ? { resume: { sessionId, workspaceDir: session.cwd } } : {}),
      line: inOwnFolder
        ? `Moved in from the Claude Code session "${session.title}". Works in ${session.cwd ?? session.projectPath}; the next prompt continues that session.`
        : `Moved in from the Claude Code session "${session.title}". Works in its own village workspace; the next prompt carries the recent exchanges.`,
    });
    const name = view.profile.name;
    return {
      ok: true,
      villagerId: added.villagerId,
      summary: inOwnFolder ? `${name} moved in and continues "${session.title}" in ${session.projectName}.` : `${name} moved in with "${session.title}".`,
    };
  }

  private async importConversation(conversationId: string): Promise<ImportReply> {
    const selection = this.selected;
    if (selection === undefined || !selection.ids.has(conversationId)) {
      return { ok: false, reason: 'That conversation is not in the chosen export. Choose the export file again.' };
    }
    const origin: ImportOrigin = { source: 'claude-ai', id: conversationId };
    if (isKnown(await this.deps.controller.knownImports(), origin)) return { ok: false, reason: 'This conversation already lives in the village.' };
    if (this.selected !== selection) return { ok: false, reason: 'The export selection was closed.' };
    const read = await selection.reread();
    if (this.selected !== selection) return { ok: false, reason: 'The export selection was closed.' };
    if (!read.ok) return read;
    const conversation = read.conversations.find(({ id }) => id === conversationId);
    if (conversation === undefined || conversation.messages.length === 0) return { ok: false, reason: 'That conversation is not in the chosen export. Choose the export file again.' };
    const added = await this.deps.addVillager();
    if (!added.ok) return added;
    const view = await this.deps.controller.moveInImported(added.villagerId, {
      title: conversation.title,
      messages: conversation.messages,
      origin,
      sourceName: SOURCE_NAMES['claude-ai'],
      provider: this.deps.provider,
      line: `Moved in from the claude.ai conversation "${conversation.title}". The next prompt carries the recent exchanges.`,
    });
    return { ok: true, villagerId: added.villagerId, summary: `${view.profile.name} moved in with "${conversation.title}".` };
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
