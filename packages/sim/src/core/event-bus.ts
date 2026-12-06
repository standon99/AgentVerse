/** A synchronous typed publish/subscribe channel. Synchronous so listeners see events in tick order. */
export class EventBus<E> {
  private readonly listeners = new Set<(event: E) => void>();

  /** Returns an unsubscribe function. */
  subscribe(listener: (event: E) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: E): void {
    for (const listener of this.listeners) listener(event);
  }

  get hasListeners(): boolean {
    return this.listeners.size > 0;
  }
}
