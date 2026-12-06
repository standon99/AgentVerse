import type { AgentEvent, AppSnapshot, VillageBridge, VillagerId, VillagerView } from '@agent-village/protocol';

/** What a villager is saying right now, built from raw agent events between snapshots. */
export interface LiveSpeech {
  /** The latest status line ("Reading files"). */
  readonly status: string | undefined;
  /** Assistant text streamed so far in the current message. */
  readonly streaming: string;
}

/** Longest line shown in a working villager's bubble. */
export const BUBBLE_LINE_LENGTH = 80;

/**
 * The view's copy of app state: the latest snapshot plus live speech from streaming events.
 * It is the single thing UI pieces read from and subscribe to.
 */
export class VillageState {
  private snapshot: AppSnapshot = { villagers: [], credentials: { hasApiKey: false, encryptionAvailable: false } };
  private readonly speech = new Map<VillagerId, LiveSpeech>();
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

  get current(): AppSnapshot {
    return this.snapshot;
  }

  villager(id: VillagerId): VillagerView | undefined {
    return this.snapshot.villagers.find((v) => v.profile.id === id);
  }

  speechOf(id: VillagerId): LiveSpeech {
    return this.speech.get(id) ?? { status: undefined, streaming: '' };
  }

  /** One line for a working villager's bubble: the tail of streaming text, else the status. */
  bubbleLine(id: VillagerId): string | undefined {
    const { status, streaming } = this.speechOf(id);
    const text = streaming.length > 0 ? streaming : status;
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
    this.snapshot = snapshot;
    this.notify();
  }

  private onAgentEvent(event: AgentEvent): void {
    const previous = this.speechOf(event.villagerId);
    switch (event.type) {
      case 'turn-started':
        this.speech.set(event.villagerId, { status: undefined, streaming: '' });
        break;
      case 'status':
        // A new status means any previous message is complete; show the status instead.
        this.speech.set(event.villagerId, { status: event.text, streaming: '' });
        break;
      case 'text-delta':
        this.speech.set(event.villagerId, { ...previous, streaming: previous.streaming + event.text });
        break;
      case 'message':
        this.speech.set(event.villagerId, { ...previous, streaming: '', status: lastLine(event.text) });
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
