import type { AgentEvent, AppSnapshot, CredentialStatus, StatusKind, VillageBridge, VillagerId, VillagerView } from '@agentverse/protocol';

/**
 * What a villager is saying right now, built from raw agent events between snapshots. None of it
 * is stored: completed replies reach the journal through snapshots, and status lines are
 * deliberately transient.
 */
export interface LiveSpeech {
  /** The latest status line of the running turn ("Reading files"), cleared when a reply completes or the turn ends. */
  readonly status: string | undefined;
  /** What the latest status line describes (thinking, a tool), so the villager can act it out. */
  readonly statusKind: StatusKind | undefined;
  /** Assistant text streamed so far in the current message. */
  readonly streaming: string;
  /** The newest short thing to show over a working villager: a status, or the last line of a finished reply. */
  readonly headline: string | undefined;
}

type VillageSnapshot = AppSnapshot & { readonly credentials: CredentialStatus };

const SILENT: LiveSpeech = { status: undefined, statusKind: undefined, streaming: '', headline: undefined };

/** Longest line shown in a working villager's bubble. */
export const BUBBLE_LINE_LENGTH = 80;

/**
 * The view's copy of app state: the latest snapshot plus live speech from streaming events.
 * It is the single thing UI pieces read from and subscribe to.
 */
export class VillageState {
  private snapshot: VillageSnapshot = { villagers: [], credentials: { anthropic: false, openai: false, encryptionAvailable: false } };
  private readonly speech = new Map<VillagerId, LiveSpeech>();
  /**
   * Villagers whose streamed reply is complete but may not be in the journal yet. The `message`
   * event arrives just before the snapshot that journals it; clearing the streamed text at the
   * event would make the reply vanish for a moment, so it is cleared at the next snapshot.
   */
  private readonly settled = new Set<VillagerId>();
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribers: (() => void)[] = [];

  constructor(private readonly bridge: VillageBridge) {}

  async connect(): Promise<void> {
    this.unsubscribers.push(
      this.bridge.onSnapshot((snapshot) => this.setSnapshot(snapshot)),
      this.bridge.onAgentEvent((event) => this.onAgentEvent(event)),
    );
    this.setSnapshot(await this.bridge.getSnapshot());
  }

  disconnect(): void {
    this.unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe());
  }

  get current(): VillageSnapshot {
    return this.snapshot;
  }

  villager(id: VillagerId): VillagerView | undefined {
    return this.snapshot.villagers.find((v) => v.profile.id === id);
  }

  speechOf(id: VillagerId): LiveSpeech {
    return this.speech.get(id) ?? SILENT;
  }

  /** One line for a working villager's bubble: the tail of streaming text, else the headline. */
  bubbleLine(id: VillagerId): string | undefined {
    const { headline, streaming } = this.speechOf(id);
    const text = streaming.length > 0 ? streaming : headline;
    if (!text) {
      return undefined;
    }
    const single = text.replace(/\s+/g, ' ').trim();
    return single.length > BUBBLE_LINE_LENGTH ? `…${single.slice(-(BUBBLE_LINE_LENGTH - 1))}` : single;
  }

  /** Called when state changes in a way the UI should redraw. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setSnapshot(snapshot: AppSnapshot): void {
    const { credentials } = snapshot;
    this.snapshot = 'hasApiKey' in credentials
      ? { ...snapshot, credentials: { anthropic: credentials.hasApiKey, openai: false, encryptionAvailable: credentials.encryptionAvailable } }
      : { ...snapshot, credentials };
    for (const id of this.settled) {
      const previous = this.speechOf(id);
      this.speech.set(id, { ...previous, streaming: '' });
    }
    this.settled.clear();
    this.notify();
  }

  private onAgentEvent(event: AgentEvent): void {
    const id = event.villagerId;
    const previous = this.speechOf(id);
    switch (event.type) {
      case 'turn-started':
      case 'turn-finished':
        // Nothing from one turn should linger into the next, including text cut off by an interrupt.
        this.settled.delete(id);
        this.speech.set(id, SILENT);
        break;
      case 'status':
        this.settled.delete(id);
        // A new status means any previous message is complete; show the status instead.
        this.speech.set(id, { status: event.text, statusKind: event.kind, streaming: '', headline: event.text });
        break;
      case 'text-delta': {
        // A delta after a settled reply starts the next message.
        const base = this.settled.delete(id) ? '' : previous.streaming;
        this.speech.set(id, { ...previous, streaming: base + event.text });
        break;
      }
      case 'message':
        this.settled.add(id);
        this.speech.set(id, { ...previous, status: undefined, statusKind: undefined, headline: lastLine(event.text) });
        break;
      default:
        return;
    }
    this.notify();
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }
}

function lastLine(text: string): string {
  const lines = text.split('\n').filter((line) => line.trim().length > 0);
  return lines.at(-1) ?? text;
}
