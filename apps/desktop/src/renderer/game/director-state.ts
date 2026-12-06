import type { DirectorBridge, DirectorView } from '@agent-village/protocol';

/** The view's copy of the director's state, for the town hall panel. */
export class DirectorState {
  private view: DirectorView | undefined;
  private readonly listeners = new Set<(view: DirectorView) => void>();
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly bridge: DirectorBridge) {}

  async connect(): Promise<void> {
    this.unsubscribe = this.bridge.onDirectorUpdate((view) => this.set(view));
    this.set(await this.bridge.getDirector());
  }

  disconnect(): void {
    this.unsubscribe?.();
  }

  get current(): DirectorView | undefined {
    return this.view;
  }

  /** Records the state a command returned, so the panel reflects it without waiting for a push. */
  set(view: DirectorView): void {
    this.view = view;
    this.listeners.forEach((listener) => listener(view));
  }

  subscribe(listener: (view: DirectorView) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
