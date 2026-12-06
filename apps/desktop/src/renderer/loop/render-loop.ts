/** Schedules the next frame. `delayMs` 0 means "next display frame". Returns a cancel function. */
export interface FrameScheduler {
  schedule(delayMs: number, callback: (timeMs: number) => void): () => void;
}

/** Whether the game surface can be seen at all. */
export interface VisibilitySource {
  isHidden(): boolean;
  onChange(listener: () => void): () => void;
}

export interface RenderLoopOptions {
  /** Draws one frame. `deltaMs` is the time since the previous frame, capped. */
  readonly frame: (deltaMs: number, timeMs: number) => void;
  /** True while something needs smooth motion: pointer activity or a busy villager. */
  readonly isActive: () => boolean;
  readonly activeFps?: number;
  readonly ambientFps?: number;
  /** Longest step handed to `frame`, so a long pause does not teleport villagers. */
  readonly maxDeltaMs?: number;
}

/**
 * Drives rendering at 60 fps while something is happening and about 20 fps otherwise, and not
 * at all while the window is hidden. Can be stopped and resumed at any moment; the agents and
 * the app state carry on regardless, and villagers simply continue from where they were.
 */
export class RenderLoop {
  private wanted = false;
  private cancelPending: (() => void) | undefined;
  private lastTime: number | undefined;
  private readonly unsubscribeVisibility: () => void;
  private readonly activeInterval: number;
  private readonly ambientInterval: number;
  private readonly maxDelta: number;

  constructor(
    private readonly options: RenderLoopOptions,
    private readonly scheduler: FrameScheduler,
    private readonly visibility: VisibilitySource,
  ) {
    this.activeInterval = 1000 / (options.activeFps ?? 60);
    this.ambientInterval = 1000 / (options.ambientFps ?? 20);
    this.maxDelta = options.maxDeltaMs ?? 250;
    this.unsubscribeVisibility = visibility.onChange(() => this.reconcile());
  }

  get running(): boolean {
    return this.cancelPending !== undefined;
  }

  start(): void {
    this.wanted = true;
    this.reconcile();
  }

  stop(): void {
    this.wanted = false;
    this.reconcile();
  }

  /** Call on input so an ambient wait does not delay the response by up to one slow frame. */
  nudge(): void {
    if (this.running) {
      this.cancel();
      this.scheduleNext(0);
    }
  }

  dispose(): void {
    this.stop();
    this.unsubscribeVisibility();
  }

  private reconcile(): void {
    const shouldRun = this.wanted && !this.visibility.isHidden();
    if (shouldRun && !this.running) {
      // Do not count the stopped time as elapsed.
      this.lastTime = undefined;
      this.scheduleNext(0);
    } else if (!shouldRun && this.running) {
      this.cancel();
    }
  }

  private scheduleNext(delayMs: number): void {
    this.cancelPending = this.scheduler.schedule(delayMs, (time) => this.tick(time));
  }

  private cancel(): void {
    this.cancelPending?.();
    this.cancelPending = undefined;
  }

  private tick(time: number): void {
    this.cancelPending = undefined;
    const delta = this.lastTime === undefined ? 0 : Math.min(this.maxDelta, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    this.options.frame(delta, time);
    if (!this.wanted || this.visibility.isHidden()) {
      return;
    }
    const active = this.options.isActive();
    // At full rate, every display frame. Otherwise wait out the rest of the slower interval.
    this.scheduleNext(active ? 0 : Math.max(0, this.ambientInterval - this.activeInterval));
  }
}

/** requestAnimationFrame, optionally preceded by a timer for the slow ambient rate. */
export class BrowserFrameScheduler implements FrameScheduler {
  schedule(delayMs: number, callback: (timeMs: number) => void): () => void {
    let frame: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const requestFrame = (): void => {
      frame = requestAnimationFrame(callback);
    };
    if (delayMs <= 0) {
      requestFrame();
    } else {
      timer = setTimeout(requestFrame, delayMs);
    }
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }
}

export class DocumentVisibility implements VisibilitySource {
  constructor(private readonly doc: Document) {}

  isHidden(): boolean {
    return this.doc.visibilityState === 'hidden';
  }

  onChange(listener: () => void): () => void {
    this.doc.addEventListener('visibilitychange', listener);
    return () => this.doc.removeEventListener('visibilitychange', listener);
  }
}
