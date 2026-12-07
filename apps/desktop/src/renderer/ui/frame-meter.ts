/** One frames-per-second sample is this long, matching the host's 3 second poll. */
export const FRAME_WINDOW_MS = 3000;

/**
 * Counts frames from the render loop and reports frames per second once a window has elapsed.
 * `note` does nothing while stopped, so a closed usage row does not record frames.
 */
export class FrameMeter {
  private on = false;
  private frames = 0;
  private startedAt = 0;

  constructor(private readonly onSample: (fps: number) => void) {}

  get sampling(): boolean {
    return this.on;
  }

  start(now: number): void {
    this.on = true;
    this.frames = 0;
    this.startedAt = now;
  }

  stop(): void {
    this.on = false;
    this.frames = 0;
  }

  note(now: number): void {
    if (!this.on) return;
    this.frames += 1;
    const elapsed = now - this.startedAt;
    if (elapsed < FRAME_WINDOW_MS) return;
    const fps = (this.frames * 1000) / elapsed;
    this.frames = 0;
    this.startedAt = now;
    this.onSample(fps);
  }
}
