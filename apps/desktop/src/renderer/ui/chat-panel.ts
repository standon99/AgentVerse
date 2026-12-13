import type { VillagerActivity, VillagerId } from '@agentverse/protocol';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import { focusForTyping } from '../input/input-kind.js';
import type { LibraryState } from '../game/library-state.js';
import type { VillageState } from '../game/village-state.js';
import { contextChipText } from './conversation-bubble.js';
import { ConversationView, conversationContent } from './conversation-view.js';
import { button, el } from './dom.js';
import { LibrarySwitch } from './library-switch.js';
import type { MatchRange } from './search-model.js';
import { SidePanel } from './side-panel.js';

const ACTIVITY_TEXT: Record<VillagerActivity, string> = {
  dormant: 'Asleep. Sending a message wakes it.',
  idle: 'Ready',
  working: 'Working…',
  'waiting-approval': 'Waiting for your approval',
  'has-result': 'Has a result for you',
};

/**
 * The full conversation with one villager, opened by double-click or the menu: chat bubbles with
 * timestamps, the reply streaming in, inline approval, and a multi-line prompt box.
 */
export class ChatPanel {
  private readonly panel: SidePanel;
  private readonly conversation: ConversationView;
  private readonly prompt: HTMLTextAreaElement;
  private readonly send: HTMLButtonElement;
  private readonly stop: HTMLButtonElement;
  private readonly context: HTMLDivElement;
  private readonly contextText: HTMLSpanElement;
  private villagerId: VillagerId | undefined;
  /** The "Share library facts" switch, when the view has a library to share. */
  private readonly librarySwitch: LibrarySwitch | undefined;

  constructor(
    layer: HTMLElement,
    private readonly state: VillageState,
    private readonly commands: CommandRegistry<VillageCommands>,
    private readonly library?: LibraryState,
  ) {
    this.panel = new SidePanel(layer, 'chat-panel');
    this.conversation = new ConversationView({
      variant: 'chat',
      emptyText: 'No messages yet.',
      allow: () => this.runOnVillager('villager.allow'),
      deny: () => this.runOnVillager('villager.deny'),
    });
    this.prompt = el('textarea', { className: 'chat-prompt', attrs: { rows: '3', enterkeyhint: 'send', placeholder: 'Write a message…', 'aria-label': 'Message' } });
    this.prompt.maxLength = 20_000;
    this.send = button('Send', () => this.submit(), 'button primary');
    this.stop = button('Stop', () => this.runOnVillager('villager.interrupt'), 'button danger');
    this.stop.title = 'Interrupt the current task';
    this.contextText = el('span', { className: 'cb-context-text' });
    const discard = button('×', () => this.runOnVillager('villager.discardContext'), 'cb-context-discard');
    discard.setAttribute('aria-label', 'Discard shared context');
    discard.title = 'Discard shared context';
    this.context = el('div', { className: 'cb-context chat-context' }, this.contextText, discard);
    this.context.hidden = true;
    const composer = el(
      'div',
      { className: 'chat-composer' },
      this.context,
      this.prompt,
      el('div', { className: 'chat-actions' }, el('span', { className: 'muted small' }, el('span', { className: 'for-keys', text: 'Enter to send · Shift+Enter for a new line' })), this.stop, this.send),
    );
    this.panel.body.append(this.conversation.element, composer);
    if (library) {
      this.librarySwitch = new LibrarySwitch((sharesLibrary) => {
        if (this.villagerId) this.commands.execute('villager.update', { villagerId: this.villagerId, patch: { sharesLibrary } });
      });
      composer.prepend(this.librarySwitch.element);
      library.subscribe(() => this.update());
    }

    this.prompt.addEventListener('keydown', (event) => {
      // Not while an input method is composing: there Enter confirms the composition.
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        this.submit();
      }
    });
    this.panel.onClose(() => {
      this.villagerId = undefined;
      this.conversation.clearMatch();
    });
    state.subscribe(() => this.update());
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  /** Pixels at the right of the window hidden by this panel; see SidePanel.coveredWidth. */
  coveredWidth(viewportWidth: number): number {
    return this.panel.coveredWidth(viewportWidth);
  }

  /** Pixels at the bottom of the window hidden by this panel as a sheet; see SidePanel.coveredHeight. */
  coveredHeight(viewport: { readonly width: number; readonly height: number }): number {
    return this.panel.coveredHeight(viewport);
  }

  /** The villager whose chat is open, if any. */
  get openFor(): VillagerId | undefined {
    return this.panel.isOpen ? this.villagerId : undefined;
  }

  open(villagerId: VillagerId): void {
    const switching = this.villagerId !== villagerId;
    if (switching) {
      // A half-written message was meant for the previous villager.
      this.prompt.value = '';
    }
    this.villagerId = villagerId;
    this.panel.open();
    this.update();
    this.conversation.scrollToLatest();
    focusForTyping(this.prompt);
  }

  revealMatch(messageId: string, range: MatchRange): void {
    this.conversation.revealMatch(messageId, range);
  }

  clearMatch(): void {
    this.conversation.clearMatch();
  }

  focusPrompt(): void {
    focusForTyping(this.prompt);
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
    this.panel.setTitle(view.profile.name);
    const alert = view.activity === 'waiting-approval' || view.activity === 'has-result';
    this.panel.setSubtitle(ACTIVITY_TEXT[view.activity], alert ? 'alert' : 'normal');
    this.conversation.update(conversationContent(this.state, view));
    this.context.hidden = view.contextFrom === undefined;
    this.contextText.textContent = view.contextFrom ? contextChipText(view.contextFrom) : '';
    const busy = view.activity === 'working' || view.activity === 'waiting-approval';
    this.send.disabled = busy;
    this.send.title = busy ? `${view.profile.name} is busy. Stop it or wait for it to finish.` : '';
    this.stop.hidden = !busy;
    this.librarySwitch?.update(view.profile, this.library?.isOpen === true);
  }

  private submit(): void {
    const text = this.prompt.value.trim();
    const id = this.villagerId;
    if (!id || text.length === 0 || this.send.disabled) {
      return;
    }
    if (this.commands.execute('villager.send', { villagerId: id, text })) {
      this.prompt.value = '';
      // Sending is a clear sign the user wants to see the answer.
      this.conversation.scrollToLatest();
    }
  }

  private runOnVillager(command: 'villager.interrupt' | 'villager.allow' | 'villager.deny' | 'villager.discardContext'): void {
    if (this.villagerId) {
      this.commands.execute(command, { villagerId: this.villagerId });
    }
  }
}
