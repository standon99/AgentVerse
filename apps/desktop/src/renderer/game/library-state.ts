import type { LibraryBridge, LibraryUpdate, LibraryView } from '@agentverse/protocol';

/** The view's copy of the village library, for the library panel and the chat's switch. */
export class LibraryState {
  private view: LibraryView | undefined;
  private readonly listeners = new Set<(update: LibraryUpdate) => void>();
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly bridge: LibraryBridge) {}

  async connect(): Promise<void> {
    this.unsubscribe = this.bridge.onLibraryUpdate((update) => this.apply(update));
    this.set(await this.bridge.getLibrary());
  }

  disconnect(): void {
    this.unsubscribe?.();
  }

  get current(): LibraryView | undefined {
    return this.view;
  }

  /** Whether a library building stands. */
  get isOpen(): boolean {
    return this.view?.open === true;
  }

  /** Records the library a command returned, so the panel shows it without waiting for a push. */
  set(view: LibraryView): void {
    this.apply({ view });
  }

  apply(update: LibraryUpdate): void {
    this.view = update.view;
    this.listeners.forEach((listener) => listener(update));
  }

  subscribe(listener: (update: LibraryUpdate) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
