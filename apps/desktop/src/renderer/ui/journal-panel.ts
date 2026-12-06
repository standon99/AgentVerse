import type { JournalEntry, VillagerActivity, VillagerId } from '@agent-village/protocol';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { VillageState } from '../game/village-state.js';
import { button, el, formatTime } from './dom.js';
import { SidePanel } from './side-panel.js';

const ACTIVITY_TEXT: Record<VillagerActivity, string> = {
  dormant: 'Asleep. Sending a prompt wakes it.',
  idle: 'Ready for a prompt.',
  working: 'Working…',
  'waiting-approval': 'Waiting for your approval.',
  'has-result': 'Has a result for you.',
};

const ROLE_TEXT: Record<JournalEntry['role'], string> = {
  user: 'You',
  assistant: 'Villager',
  status: 'Status',
  system: 'Note',
};

/** The full transcript of one villager, with timestamps, and a multi-line prompt box. */
export class JournalPanel {
  private readonly panel: SidePanel;
  private readonly status: HTMLParagraphElement;
  private readonly list: HTMLOListElement;
  private readonly streaming: HTMLDivElement;
  private readonly prompt: HTMLTextAreaElement;
  private readonly send: HTMLButtonElement;
  private readonly interrupt: HTMLButtonElement;
  private villagerId: VillagerId | undefined;
  private renderedCount = 0;

  constructor(
    layer: HTMLElement,
    private readonly state: VillageState,
    private readonly commands: CommandRegistry<VillageCommands>,
  ) {
    this.panel = new SidePanel(layer, 'journal-panel');
    this.status = el('p', { className: 'muted' });
    this.list = el('ol', { className: 'journal-list' });
    this.streaming = el('div', { className: 'journal-entry assistant streaming' });
    this.prompt = el('textarea', { className: 'journal-prompt', attrs: { rows: '3', placeholder: 'Write a prompt… (Ctrl+Enter to send)', 'aria-label': 'Prompt' } });
    this.prompt.maxLength = 20_000;
    this.send = button('Send', () => this.submit(), 'button primary');
    this.interrupt = button('Interrupt', () => this.runOnVillager('villager.interrupt'));
    const scroller = el('div', { className: 'journal-scroll' }, this.list, this.streaming);
    const composer = el('div', { className: 'journal-composer' }, this.prompt, el('div', { className: 'journal-actions' }, this.interrupt, this.send));
    this.panel.body.append(this.status, scroller, composer);

    this.prompt.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.submit();
      }
    });
    this.panel.onClose(() => {
      this.villagerId = undefined;
    });
    state.subscribe(() => this.update());
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  open(villagerId: VillagerId): void {
    if (this.villagerId !== villagerId) {
      this.list.replaceChildren();
      this.renderedCount = 0;
    }
    this.villagerId = villagerId;
    this.panel.open();
    this.update();
    this.scrollToEnd();
    this.prompt.focus();
  }

  close(): void {
    this.panel.close();
  }

  private update(): void {
    const id = this.villagerId;
    const view = id ? this.state.villager(id) : undefined;
    if (!id || !view || !this.panel.isOpen) {
      return;
    }
    const scroller = this.list.parentElement;
    const atEnd = !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 24;

    this.panel.setTitle(`${view.profile.name}'s journal`);
    this.status.textContent = ACTIVITY_TEXT[view.activity];
    // The journal is append-only, so only new entries need adding.
    for (const entry of view.journal.slice(this.renderedCount)) {
      this.list.append(renderEntry(entry));
    }
    this.renderedCount = view.journal.length;

    const live = this.state.speechOf(id).streaming;
    this.streaming.hidden = live.length === 0;
    this.streaming.textContent = live;

    const busy = view.activity === 'working' || view.activity === 'waiting-approval';
    this.send.disabled = busy;
    this.interrupt.hidden = !busy;
    if (atEnd) {
      this.scrollToEnd();
    }
  }

  private submit(): void {
    const text = this.prompt.value.trim();
    const id = this.villagerId;
    if (!id || text.length === 0) {
      return;
    }
    if (this.commands.execute('villager.send', { villagerId: id, text })) {
      this.prompt.value = '';
    }
  }

  private runOnVillager(command: 'villager.interrupt'): void {
    if (this.villagerId) {
      this.commands.execute(command, { villagerId: this.villagerId });
    }
  }

  private scrollToEnd(): void {
    const scroller = this.list.parentElement;
    if (scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }
}

function renderEntry(entry: JournalEntry): HTMLLIElement {
  return el(
    'li',
    { className: `journal-entry ${entry.role}` },
    el('div', { className: 'journal-meta' }, el('span', { className: 'journal-role', text: ROLE_TEXT[entry.role] }), el('time', { text: formatTime(entry.at), attrs: { datetime: entry.at } })),
    el('div', { className: 'journal-text', text: entry.text }),
  );
}
