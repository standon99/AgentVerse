/**
 * Decides when host sampling and the frame meter run.
 * The performance menu can be open with the Usage row closed: nothing is sampled then.
 */
export class UsageMonitor {
  private row = false;
  private live = false;

  constructor(
    private readonly host: { start(): void; stop(): void },
    private readonly frames: { start(now: number): void; stop(): void },
    private readonly now: () => number,
  ) {}

  get sampling(): boolean {
    return this.live;
  }

  /** The menu closed, or another menu replaced it. */
  menuClosed(): void {
    this.row = false;
    this.setLive(false);
  }

  setRow(open: boolean): void {
    this.row = open;
    this.setLive(open);
  }

  private setLive(live: boolean): void {
    if (live === this.live) return;
    this.live = live;
    if (live) {
      this.host.start();
      this.frames.start(this.now());
    } else {
      this.host.stop();
      this.frames.stop();
    }
  }
}
