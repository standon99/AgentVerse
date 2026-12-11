import type { ClaudeCodeListing, ClaudeCodeSessionItem, ExportConversationItem, ExportListing, ImportBridge, ImportReply, ImportRequest, ImportWorkspace } from '@agentverse/protocol';
import { button, el } from './dom.js';
import { conversationConfirmation, conversationRows, sessionConfirmation, sessionRows, sessionsIntro, type ImportRow, type ImportRows } from './import-model.js';

export interface ImportViewDeps {
  readonly importer: ImportBridge;
  /** Says how an import went, as the register's other actions do. */
  readonly notify: (text: string, tone: 'info' | 'refusal') => void;
  /** Back to the register's list. */
  readonly onBack: () => void;
  readonly now: () => number;
}

type Tab = 'claude-code' | 'claude-ai';

type SessionsState = { readonly kind: 'idle' } | { readonly kind: 'loading' } | { readonly kind: 'loaded'; readonly listing: ClaudeCodeListing };
type ExportState = { readonly kind: 'none' } | { readonly kind: 'loading' } | { readonly kind: 'loaded'; readonly listing: Exclude<ExportListing, { cancelled: true }> };

/**
 * The town hall's import view, shown in place of the register's list: Claude Code sessions on
 * this computer, or the conversations of a claude.ai export the user picks. Choosing one opens a
 * short confirmation under it; for a session it asks where the villager will work.
 */
export class ImportView {
  readonly element: HTMLElement;
  private generation = 0;
  private tab: Tab = 'claude-code';
  private sessions: SessionsState = { kind: 'idle' };
  private exported: ExportState = { kind: 'none' };
  /** The row whose confirmation is open. */
  private chosen: string | undefined;
  private workspace: ImportWorkspace = 'session-folder';
  private busy = false;
  private readonly tabs: Record<Tab, HTMLButtonElement>;
  private readonly search: HTMLInputElement;
  private readonly toolbar: HTMLDivElement;
  private readonly list: HTMLUListElement;
  private readonly note: HTMLParagraphElement;
  private readonly intro: HTMLParagraphElement;

  constructor(private readonly deps: ImportViewDeps) {
    const back = button('‹ Back', () => deps.onBack(), 'button');
    back.title = 'Back to the register';
    this.tabs = {
      'claude-code': this.tabButton('claude-code', 'Claude Code on this computer'),
      'claude-ai': this.tabButton('claude-ai', 'claude.ai export'),
    };
    this.search = el('input', { className: 'import-search', attrs: { type: 'search', autocomplete: 'off', placeholder: 'Search by project or title', 'aria-label': 'Search' } });
    this.search.addEventListener('input', () => {
      this.chosen = undefined;
      this.renderList();
    });
    this.toolbar = el('div', { className: 'import-toolbar' });
    this.list = el('ul', { className: 'register-list import-list', attrs: { 'aria-label': 'Chats to import' } });
    this.note = el('p', { className: 'muted small import-note' });
    this.intro = el('p', { className: 'muted small import-intro' });
    this.intro.hidden = true;
    this.element = el(
      'div',
      { className: 'import-view' },
      el('div', { className: 'import-header' }, back, el('h3', { text: 'Import chats' })),
      el('div', { className: 'import-tabs', attrs: { role: 'tablist' } }, this.tabs['claude-code'], this.tabs['claude-ai']),
      this.toolbar,
      this.intro,
      this.search,
      this.list,
      this.note,
    );
  }

  /** Shows the view afresh, on the Claude Code tab, listing the sessions again. */
  open(): void {
    this.chosen = undefined;
    this.search.value = '';
    this.sessions = { kind: 'idle' };
    this.select('claude-code');
  }

  /** Drops the export selection when the register puts this view away. */
  close(): void {
    this.generation++;
    this.exported = { kind: 'none' };
    void this.deps.importer.clearClaudeExport().catch(() => {});
  }

  private tabButton(tab: Tab, label: string): HTMLButtonElement {
    const element = button(label, () => this.select(tab), 'import-tab');
    element.setAttribute('role', 'tab');
    return element;
  }

  private select(tab: Tab): void {
    this.tab = tab;
    this.chosen = undefined;
    for (const [id, element] of Object.entries(this.tabs)) {
      element.setAttribute('aria-selected', String(id === tab));
      element.classList.toggle('selected', id === tab);
    }
    if (tab === 'claude-code' && this.sessions.kind === 'idle') void this.loadSessions();
    this.render();
  }

  private async loadSessions(): Promise<void> {
    this.sessions = { kind: 'loading' };
    this.render();
    let listing: ClaudeCodeListing;
    try {
      listing = await this.deps.importer.listClaudeCodeSessions();
    } catch {
      listing = { ok: false, reason: 'The sessions could not be listed.' };
    }
    this.sessions = { kind: 'loaded', listing };
    this.render();
  }

  private async pickExport(): Promise<void> {
    const generation = this.generation;
    this.exported = { kind: 'loading' };
    this.render();
    let listing: ExportListing;
    try {
      listing = await this.deps.importer.pickClaudeExport();
    } catch {
      listing = { ok: false, reason: 'The export could not be read.' };
    }
    if (generation !== this.generation) return;
    this.exported = isCancelled(listing) ? { kind: 'none' } : { kind: 'loaded', listing };
    this.chosen = undefined;
    this.render();
  }

  private render(): void {
    this.renderToolbar();
    this.renderList();
  }

  private renderToolbar(): void {
    if (this.tab === 'claude-code') {
      const refresh = button('Refresh', () => void this.loadSessions(), 'button');
      refresh.disabled = this.sessions.kind === 'loading';
      this.toolbar.replaceChildren(el('span', { className: 'muted small', text: 'Sessions Claude Code saved, newest first.' }), refresh);
      return;
    }
    const picked = this.exported.kind === 'loaded' && this.exported.listing.ok ? this.exported.listing.fileName : undefined;
    const choose = button(picked === undefined ? 'Choose conversations.json…' : 'Choose another file…', () => void this.pickExport(), picked === undefined ? 'button primary' : 'button');
    choose.disabled = this.exported.kind === 'loading';
    this.toolbar.replaceChildren(el('span', { className: 'muted small', text: picked === undefined ? 'Request an export in claude.ai settings, extract the zip, then choose conversations.json.' : `From ${picked}` }), choose);
  }

  private renderList(): void {
    const now = this.deps.now();
    let rows: ImportRows | undefined;
    let message: { text: string; alert: boolean } | undefined;
    let intro: string | undefined;
    if (this.tab === 'claude-code') {
      if (this.sessions.kind !== 'loaded') message = { text: 'Looking for sessions…', alert: false };
      else if (!this.sessions.listing.ok) message = { text: this.sessions.listing.reason, alert: true };
      else {
        const { sessions, total, folder } = this.sessions.listing;
        rows = sessionRows(sessions, this.search.value, now, total, folder);
        intro = sessionsIntro(sessions.length, total, folder);
      }
    } else if (this.exported.kind === 'none') {
      message = { text: 'No export chosen yet.', alert: false };
    } else if (this.exported.kind === 'loading') {
      message = { text: 'Reading the export…', alert: false };
    } else if (!this.exported.listing.ok) {
      message = { text: 'reason' in this.exported.listing ? this.exported.listing.reason : '', alert: true };
    } else {
      rows = conversationRows(this.exported.listing.conversations, this.search.value, now);
      const skipped = this.exported.listing.emptySkipped;
      if (skipped > 0 && rows.note === undefined) rows = { ...rows, note: skipped === 1 ? '1 empty conversation is not shown.' : `${skipped} empty conversations are not shown.` };
    }
    this.intro.textContent = intro ?? '';
    this.intro.hidden = intro === undefined;
    this.search.hidden = rows === undefined;
    this.list.hidden = rows === undefined;
    if (rows === undefined) {
      this.list.replaceChildren();
      this.note.textContent = message?.text ?? '';
      this.note.className = message?.alert ? 'notice import-note' : 'muted small import-note';
      return;
    }
    this.list.replaceChildren(...rows.rows.map((row) => this.rowElement(row)));
    this.note.textContent = rows.note ?? '';
    this.note.className = 'muted small import-note';
  }

  private rowElement(row: ImportRow): HTMLLIElement {
    const open = this.chosen === row.id;
    const heading = el(
      'div',
      { className: 'register-text' },
      el('div', { className: 'register-line' }, el('span', { className: 'import-title', text: row.title }), el('span', { className: 'register-state', text: row.alreadyHere ? 'Already here' : '' })),
      el('div', { className: 'muted small import-details', text: row.project === '' ? row.details : `${row.project} · ${row.details}` }),
    );
    const element = el('li', { className: `register-row import-row${open ? ' open' : ''}${row.alreadyHere ? ' here' : ''}` }, heading);
    element.title = row.tooltip;
    if (row.alreadyHere) {
      element.setAttribute('aria-disabled', 'true');
      return element;
    }
    heading.setAttribute('role', 'button');
    heading.tabIndex = 0;
    const toggle = (): void => {
      this.chosen = open ? undefined : row.id;
      this.workspace = 'session-folder';
      this.renderList();
    };
    heading.addEventListener('click', toggle);
    heading.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggle();
      }
    });
    if (open) element.append(this.confirmation(row.id));
    return element;
  }

  /** The confirmation under the chosen row: what will happen, the workspace choice for a session, and the buttons. */
  private confirmation(id: string): HTMLElement {
    const box = el('div', { className: 'import-confirm' });
    const cancel = button('Cancel', () => {
      this.chosen = undefined;
      this.renderList();
    }, 'button');
    if (this.tab === 'claude-code') {
      const session = this.findSession(id);
      if (!session) return box;
      const confirmation = sessionConfirmation(session);
      if (confirmation.choices.find((choice) => choice.id === this.workspace)?.refusal !== undefined) this.workspace = confirmation.preselected;
      const fieldset = el('fieldset', { className: 'import-choices' }, el('legend', { className: 'field-label', text: 'Where the villager works' }));
      for (const choice of confirmation.choices) {
        const input = el('input', { attrs: { type: 'radio', name: `import-workspace-${id}`, value: choice.id } });
        input.checked = choice.id === this.workspace;
        input.disabled = choice.refusal !== undefined;
        input.addEventListener('change', () => {
          if (input.checked) this.workspace = choice.id;
        });
        fieldset.append(
          el('label', { className: `import-choice${choice.refusal !== undefined ? ' unavailable' : ''}` }, input, el('span', {}, el('strong', { text: choice.label }), el('span', { className: 'small', text: ` ${choice.refusal ?? choice.detail}` }))),
        );
      }
      const go = button('Move in', () => void this.run({ source: 'claude-code', sessionId: id, workspace: this.workspace }), 'button primary');
      go.disabled = this.busy;
      box.append(el('p', { className: 'small', text: confirmation.summary }), fieldset, el('div', { className: 'settings-actions' }, cancel, go));
      return box;
    }
    const conversation = this.findConversation(id);
    if (!conversation) return box;
    const go = button('Move in', () => void this.run({ source: 'claude-ai', conversationId: id }), 'button primary');
    go.disabled = this.busy;
    box.append(el('p', { className: 'small', text: conversationConfirmation(conversation) }), el('div', { className: 'settings-actions' }, cancel, go));
    return box;
  }

  private async run(request: ImportRequest): Promise<void> {
    if (this.busy) return;
    const generation = this.generation;
    this.busy = true;
    this.renderList();
    let reply: ImportReply;
    try {
      reply = await this.deps.importer.importChat(request);
    } catch {
      reply = { ok: false, reason: 'The chat could not be imported.' };
    }
    this.busy = false;
    this.deps.notify(reply.ok ? reply.summary : reply.reason, reply.ok ? 'info' : 'refusal');
    if (generation !== this.generation) return;
    if (!reply.ok) {
      this.renderList();
      return;
    }
    // What is already here has changed: the session list is read again next time, the export's row is marked now.
    this.sessions = { kind: 'idle' };
    if (this.exported.kind === 'loaded' && this.exported.listing.ok && request.source === 'claude-ai') {
      const listing = this.exported.listing;
      this.exported = { kind: 'loaded', listing: { ...listing, conversations: listing.conversations.map((c) => (c.conversationId === request.conversationId ? { ...c, alreadyHere: true } : c)) } };
    }
    this.chosen = undefined;
    if (request.source === 'claude-code') this.deps.onBack();
    else this.renderList();
  }

  private findSession(id: string): ClaudeCodeSessionItem | undefined {
    return this.sessions.kind === 'loaded' && this.sessions.listing.ok ? this.sessions.listing.sessions.find((session) => session.sessionId === id) : undefined;
  }

  private findConversation(id: string): ExportConversationItem | undefined {
    return this.exported.kind === 'loaded' && this.exported.listing.ok ? this.exported.listing.conversations.find((conversation) => conversation.conversationId === id) : undefined;
  }
}

function isCancelled(listing: ExportListing): listing is Extract<ExportListing, { cancelled: true }> {
  return !listing.ok && 'cancelled' in listing;
}
