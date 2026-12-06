/**
 * Asks the core about whatever is under the cursor without flooding it: a question is sent only
 * when its key differs from the last one asked, only one is in flight at a time, questions asked
 * meanwhile are replaced by the newest, and an answer to anything but the newest question is dropped.
 */
export class LatestGate<Q, A> {
  private asked: string | undefined;
  private inFlight = false;
  private pending: { readonly query: Q; readonly key: string } | undefined;
  private version = 0;

  constructor(
    private readonly send: (query: Q) => Promise<A>,
    private readonly keyOf: (query: Q) => string,
    private readonly deliver: (query: Q, answer: A) => void,
    private readonly fail: (error: unknown) => void = () => undefined,
  ) {}

  /** Asks `query` unless it is the question already asked. */
  ask(query: Q): void {
    const key = this.keyOf(query);
    if (key === this.asked) return;
    this.asked = key;
    if (this.inFlight) {
      this.pending = { query, key };
      return;
    }
    this.start(query, key);
  }

  /** Forgets the last question and drops answers still on their way, so the same question can be asked again (the world changed). */
  reset(): void {
    this.asked = undefined;
    this.pending = undefined;
    this.version++;
  }

  private start(query: Q, key: string): void {
    this.inFlight = true;
    const version = this.version;
    this.send(query)
      .then((answer) => {
        if (key === this.asked && version === this.version) this.deliver(query, answer);
      })
      .catch((error: unknown) => this.fail(error))
      .finally(() => {
        this.inFlight = false;
        const next = this.pending;
        this.pending = undefined;
        if (next && next.key === this.asked) this.start(next.query, next.key);
      });
  }
}
