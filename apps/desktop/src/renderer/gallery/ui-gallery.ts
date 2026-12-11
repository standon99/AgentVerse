import type {
  DayPhaseName,
  WeatherName,
  AgentEvent,
  AgentEventListener,
  AppSnapshot,
  CredentialStatus,
  JournalEntry,
  ShareContextReply,
  VillageBridge,
  VillagerProfile,
  VillagerView,
} from '@agentverse/protocol';
import { longHistory, shortHistory } from '../bridge/seed-conversations.js';
import { VillageState } from '../game/village-state.js';
import { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { ScreenPoint } from '../input/pointer-source.js';
import { InlineTextEntry } from '../input/text-entry.js';
import { VillageArt } from '../art/village-art.js';
import { drawMarkers } from '../scene/markers.js';
import { EditorGallery } from './editor-gallery.js';
import { libraryCells } from './library-gallery.js';
import { AssetLoader } from '../art/asset-loader.js';
import { LookComposer } from '../art/look-composer.js';
import { portraitPainter } from '../scene/portraits.js';
import { ChatPanel } from '../ui/chat-panel.js';
import { ContextMenu } from '../ui/context-menu.js';
import { ConversationBubble } from '../ui/conversation-bubble.js';
import { button, el } from '../ui/dom.js';
import { NoticeBanner } from '../ui/notice-banner.js';
import { SettingsPanel } from '../ui/settings-panel.js';
import { SkyIndicator } from '../ui/sky-indicator.js';
import { SoundButton } from '../ui/sound-button.js';
import { SpeechBubble } from '../ui/speech-bubble.js';
import { WakePopup } from '../ui/wake-popup.js';

/**
 * `?scenario=ui-gallery`: every UI component and state laid out at once on a plain background,
 * so the whole look can be judged in one screenshot. It uses the real component classes over a
 * fixed snapshot (no village, no Pixi, no agent); buttons do nothing.
 */
export async function showGallery(host: HTMLElement): Promise<void> {
  const bridge = new StaticBridge(gallerySnapshot());
  const state = new VillageState(bridge);
  await state.connect();
  // A working villager mid-reply: the streamed text arrives as raw events, as in the app.
  bridge.emit({ type: 'status', villagerId: 'moss', kind: 'tool', text: 'Reading RELEASE.md' });
  bridge.emit({ type: 'text-delta', villagerId: 'moss', text: 'I have read the release notes. Two sections still mention the old installer, so I will' });

  // Portraits use the real composed looks, so the gallery loads the art too.
  const loader = new AssetLoader(document.baseURI);
  const portrait = portraitPainter(new LookComposer(await loader.manifest(), loader));
  const editors = await EditorGallery.create(await VillageArt.load(loader, drawMarkers(getComputedStyle(document.documentElement))));
  const gallery = new UiGallery(state, portrait, editors);
  host.append(gallery.element);
  gallery.build();
  // Bubbles measure themselves, so they are placed once the page has been laid out.
  requestAnimationFrame(() => gallery.placeBubbles());
}

const AT = new Date().toISOString();
const DAY_MS = 24 * 60 * 60 * 1000;

const GALLERY_LOOKS: Readonly<Record<string, string>> = { pip: 'farmer', bramble: 'blacksmith', moss: 'wizard', fern: 'explorer' };

function profile(id: string, name: string, overrides: Partial<VillagerProfile> = {}): VillagerProfile {
  return {
    id,
    name,
    providerId: 'simulated',
    model: 'claude-sonnet',
    trust: 'ask-risky',
    look: { preset: GALLERY_LOOKS[id] ?? 'villager' },
    workspaceDir: `/gallery/${id}`,
    createdAt: AT,
    lastActiveAt: AT,
    ...overrides,
  };
}

type GallerySnapshot = AppSnapshot & { readonly credentials: CredentialStatus };

function gallerySnapshot(): GallerySnapshot {
  const now = Date.now();
  const short = shortHistory(AT);
  const prompt: JournalEntry = { id: 'g-prompt', at: AT, role: 'user', text: 'Please update notes.md with the new plan.' };
  const villagers: VillagerView[] = [
    { profile: profile('pip', 'Pip', { sharesLibrary: true }), activity: 'idle', journal: longHistory(now) },
    {
      profile: profile('bramble', 'Bramble'),
      activity: 'waiting-approval',
      journal: [...short, prompt],
      pendingPermission: {
        id: 'g-permission',
        toolName: 'Write',
        summary: 'Write: notes.md',
        detail: 'notes.md\n+ ## Plan\n+ 1. Freeze features on Wednesday\n+ 2. Run the tests on all platforms',
        risk: 'risky',
      },
    },
    { profile: profile('moss', 'Moss'), activity: 'working', journal: [...short, { ...prompt, id: 'g-prompt-2', text: 'Check the release notes for anything out of date.' }] },
    {
      profile: profile('fern', 'Fern', { providerId: 'claude', sessionId: 's', lastActiveAt: new Date(now - 30 * DAY_MS).toISOString() }),
      activity: 'dormant',
      journal: longHistory(now),
    },
  ];
  return { villagers, credentials: { anthropic: false, openai: false, encryptionAvailable: true } };
}

/** A bridge over a fixed snapshot. Actions are ignored; events are pushed by the gallery. */
class StaticBridge implements VillageBridge {
  private readonly eventListeners = new Set<AgentEventListener>();

  constructor(private readonly snapshot: GallerySnapshot) {}

  async getSnapshot(): Promise<AppSnapshot> {
    return this.snapshot;
  }
  async sendPrompt(): Promise<void> {}
  async resolvePermission(): Promise<void> {}
  async interrupt(): Promise<void> {}
  async wake(): Promise<void> {}
  async markResultSeen(): Promise<void> {}
  async updateVillager(): Promise<void> {}
  async shareContext(): Promise<ShareContextReply> {
    return { ok: true };
  }
  async discardContext(): Promise<void> {}
  async setApiKey(): Promise<CredentialStatus> {
    return this.snapshot.credentials;
  }
  async clearApiKey(): Promise<CredentialStatus> {
    return this.snapshot.credentials;
  }
  onAgentEvent(listener: AgentEventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }
  onSnapshot(): () => void {
    return () => undefined;
  }
  emit(event: AgentEvent): void {
    this.eventListeners.forEach((listener) => listener(event));
  }
}

interface PendingBubble {
  readonly bubble: ConversationBubble;
  readonly stage: HTMLElement;
  /** Where the pretend villager stands in its stage. */
  readonly feet: ScreenPoint;
}

/** Height of the little portrait that stands in for a villager next to each bubble. */
const STAND_IN_HEIGHT = 116;

class UiGallery {
  readonly element: HTMLElement;
  private readonly commands = new CommandRegistry<VillageCommands>((command, error) => console.error(command, error));
  private readonly bubbles: PendingBubble[] = [];

  constructor(
    private readonly state: VillageState,
    private readonly portrait: (view: VillagerView) => HTMLCanvasElement,
    private readonly editors: EditorGallery,
  ) {
    this.element = el('main', { className: 'ui-gallery pixel-ui' });
  }

  build(): void {
    this.element.append(
      el('h1', { className: 'gallery-title', text: 'AgentVerse · UI gallery' }),
      el('div', { className: 'gallery-grid' }, ...this.primitiveCells(), ...this.componentCells()),
    );
  }

  placeBubbles(): void {
    for (const { bubble, stage, feet } of this.bubbles) {
      const above = { x: feet.x, y: feet.y - STAND_IN_HEIGHT - 6 };
      const below = { x: feet.x, y: feet.y + 6 };
      bubble.place(above, below, { width: stage.clientWidth, height: stage.clientHeight });
    }
  }

  private primitiveCells(): HTMLElement[] {
    const slotItems = ['Chat', 'Settings', 'Stop', 'Wake'].map((label, index) =>
      el('li', { className: `gallery-slot-item${index === 1 ? ' selected' : ''}${index === 2 ? ' disabled' : ''}`, text: label }),
    );
    const longText = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}: scroll me to see the pixel scrollbar thumb and track.`).join('\n');
    const pressed = button('Pressed', noop);
    pressed.classList.add('is-pressed');
    const pressedPrimary = button('Pressed', noop, 'button primary');
    pressedPrimary.classList.add('is-pressed');
    const disabled = button('Disabled', noop);
    disabled.disabled = true;
    const disabledPrimary = button('Disabled', noop, 'button primary');
    disabledPrimary.disabled = true;
    const close = button('×', noop, 'pixel-close');
    close.setAttribute('aria-label', 'Close');

    const disabledInput = el('input', { attrs: { type: 'text', value: 'Pip is working… (Stop to interrupt)' } });
    disabledInput.disabled = true;
    const checked = el('input', { attrs: { type: 'checkbox' } });
    checked.checked = true;

    return [
      cell(
        'Type',
        el(
          'div',
          { className: 'frame-paper gallery-pad' },
          el('h2', { text: 'Heading: Silkscreen' }),
          el('p', {
            text: 'Body text is Pixelify Sans, chosen so a long reply from a villager stays comfortable to read over several paragraphs. Numbers 0123456789 and punctuation: “quotes”, (brackets), commas.',
          }),
          el('p', { className: 'small muted', text: 'Small muted text for hints and notes.' }),
          el('pre', { text: 'npm test -- --watch\n✓ 42 tests passed  (VT323)' }),
        ),
      ),
      cell(
        'Panel families',
        el('div', { className: 'gallery-row' },
          el('div', { className: 'frame-wood gallery-pad gallery-half' }, el('h3', { text: 'Parchment' }), el('p', { text: 'In a wooden frame, for reading.' })),
          el('ul', { className: 'frame-slot gallery-slots gallery-half' }, ...slotItems),
        ),
      ),
      cell(
        'Buttons',
        el('div', { className: 'gallery-wrap' },
          button('Normal', noop),
          pressed,
          disabled,
          button('Primary', noop, 'button primary'),
          pressedPrimary,
          disabledPrimary,
          button('Danger', noop, 'button danger'),
          button('Small', noop, 'button small'),
          button('Quiet', noop, 'button quiet'),
          button('A link', noop, 'link'),
          close,
        ),
      ),
      cell(
        'Fields',
        el('div', { className: 'frame-paper gallery-pad gallery-stack' },
          el('input', { attrs: { type: 'text', placeholder: 'Ask Pip…' } }),
          el('input', { attrs: { type: 'text', value: 'Typed text' } }),
          disabledInput,
          el('textarea', { attrs: { rows: '2', placeholder: 'Write a message…' } }),
          el('select', {}, el('option', { text: 'Ask before risky actions' }), el('option', { text: 'Ask before every change' })),
          el('label', { className: 'gallery-check' }, checked, ' Checked'),
          el('label', { className: 'gallery-check' }, el('input', { attrs: { type: 'checkbox' } }), ' Unchecked'),
          el('hr'),
          el('p', { className: 'small muted', text: 'Divider above.' }),
        ),
      ),
      cell('Scrollbars', el('div', { className: 'frame-paper gallery-pad gallery-scroll' }, el('p', { text: longText }))),
    ];
  }

  private componentCells(): HTMLElement[] {
    return [
      this.bubbleCell('Bubble with history (single click)', 'pip', 'bottom'),
      this.bubbleCell('Bubble with an approval request', 'bramble', 'bottom'),
      this.bubbleCell('Bubble flipped below a villager, reply streaming', 'moss', 'top'),
      this.hoverCell(),
      this.menuCell(),
      this.stageCell('Wake pop-up (dormant villager)', 600, (stage) => {
        const view = this.state.villager('fern');
        if (view) {
          new WakePopup(stage, this.portrait).open(view, true, { wake: noop, openChat: noop, cancel: noop });
        }
      }),
      this.stageCell('Chat window: every kind of message', 680, (stage) => new ChatPanel(stage, this.state, this.commands).open('pip')),
      this.stageCell('Chat window: inline approval', 520, (stage) => new ChatPanel(stage, this.state, this.commands).open('bramble')),
      this.stageCell('Chat window: working, reply streaming', 520, (stage) => new ChatPanel(stage, this.state, this.commands).open('moss')),
      this.stageCell('Settings', 680, (stage) => new SettingsPanel(stage, this.state, this.commands, async () => ({ models: [], status: 'No models in the gallery.' })).open('pip')),
      this.stageCell('Notice banner and preview tag', 140, (stage) => new NoticeBanner(stage, this.state, this.commands, 'Browser preview: simulated agent')),
      this.skyCell(),
      this.stageCell('Sound button: on and muted', 90, (stage) => {
        const row = el('div', { className: 'corner-buttons' });
        stage.append(row);
        const on = new SoundButton(row);
        on.set(true, true);
        const off = new SoundButton(row);
        off.set(false, true);
      }),
      this.stageCell('Corner buttons (second row: editor open) and the confirm before removing a building', 260, this.editors.controlsCell(this.commands)),
      ...this.editors.cells(this.commands).map((c) => this.stageCell(c.caption, c.height, c.fill)),
      ...libraryCells(this.state, this.commands).map((c) => this.stageCell(c.caption, c.height, c.fill)),
    ];
  }

  /** The villager's portrait standing where a bubble's villager would be. */
  private standIn(stage: HTMLElement, feet: ScreenPoint, villagerId: string): void {
    const view = this.state.villager(villagerId);
    if (!view) return;
    const sprite = this.portrait(view);
    sprite.className = 'gallery-stand-in';
    sprite.style.left = `${feet.x - sprite.width / 2}px`;
    sprite.style.top = `${feet.y - sprite.height}px`;
    stage.append(sprite);
  }

  private bubbleCell(caption: string, villagerId: string, villagerAt: 'top' | 'bottom'): HTMLElement {
    return this.stageCell(caption, 380, (stage) => {
      const feet = { x: 200, y: villagerAt === 'bottom' ? 360 : 80 };
      this.standIn(stage, feet, villagerId);
      const bubble = new ConversationBubble(stage, this.state, this.commands, new InlineTextEntry());
      bubble.open(villagerId);
      this.bubbles.push({ bubble, stage, feet });
    });
  }

  private hoverCell(): HTMLElement {
    return this.stageCell('Hover bubbles: status, alert, approval, result', 330, (stage) => {
      const line = new SpeechBubble(stage);
      line.show({ kind: 'line', text: 'Reading files in the workspace', tone: 'normal' });
      line.moveTo({ x: 130, y: 60 });
      const alert = new SpeechBubble(stage);
      alert.show({ kind: 'line', text: 'Done! Hover me.', tone: 'alert' });
      alert.moveTo({ x: 380, y: 60 });
      const bramble = this.state.villager('bramble');
      if (bramble?.pendingPermission) {
        const approval = new SpeechBubble(stage);
        approval.show({ kind: 'approval', request: bramble.pendingPermission, allow: noop, deny: noop });
        approval.moveTo({ x: 130, y: 310 });
      }
      const result = new SpeechBubble(stage);
      result.show({ kind: 'result', text: 'All 42 tests pass now. The earlier failure was the network, not the code.', openChat: noop });
      result.moveTo({ x: 380, y: 310 });
    });
  }

  /** The weather indicator in every state: each weather by day, and the clear sky at each time of day. */
  private skyCell(): HTMLElement {
    const states: readonly [WeatherName, DayPhaseName][] = [
      ['clear', 'day'], ['clear', 'dawn'], ['clear', 'dusk'], ['clear', 'night'],
      ['cloudy', 'day'], ['rain', 'day'], ['storm', 'night'], ['fog', 'dawn'],
    ];
    return this.stageCell('Weather indicator: clear by day, dawn, dusk and night; cloudy, rain, storm, fog', 130, (stage) => {
      const row = el('div', { className: 'corner-buttons gallery-wrap' });
      stage.append(row);
      for (const [weather, phase] of states) new SkyIndicator(row).set(weather, phase);
    });
  }

  private menuCell(): HTMLElement {
    return this.stageCell('Right-click menu (first item focused)', 200, (stage) => {
      new ContextMenu(stage).open({ x: 24, y: 24 }, [
        { label: 'Chat', enabled: true, run: noop },
        { label: 'Settings', enabled: true, run: noop },
        { label: 'Stop', enabled: false, run: noop },
      ]);
    });
  }

  private stageCell(caption: string, height: number, fill: (stage: HTMLElement) => void): HTMLElement {
    const stage = el('div', { className: 'gallery-stage' });
    stage.style.height = `${height}px`;
    const result = cell(caption, stage);
    fill(stage);
    return result;
  }
}

function cell(caption: string, ...content: HTMLElement[]): HTMLElement {
  return el('section', { className: 'gallery-cell' }, el('h2', { className: 'gallery-caption', text: caption }), ...content);
}

function noop(): void {}
