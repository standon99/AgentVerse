import type { DirectorBrain, DirectorCommand, DirectorView } from '@agent-village/protocol';
import { Director, type DirectorEvent, type DirectorModel, type DirectorWorld } from '@agent-village/director';
import type { DocumentStore, Scheduler } from '../ports.js';
import { DirectorViewModel } from './director-view-model.js';
import { DEFAULT_BRAIN, readBrain } from './brains.js';

/** Builds the planning backend for a brain choice. Main and the browser preview supply their own. */
export interface DirectorBrainFactory {
  create(brain: DirectorBrain): DirectorModel;
}

export interface DirectorServiceDeps {
  readonly store: DocumentStore;
  readonly brains: DirectorBrainFactory;
  readonly now: () => number;
  readonly scheduler: Scheduler;
  readonly reportError: (message: string, error: unknown) => void;
}

const DOCUMENT_FORMAT = 'agent-village/director-host';
/** Saves are gathered up: a burst of changes (a plan with several outcomes) is one write. */
const SAVE_DELAY_MS = 2000;

interface SavedDocument {
  readonly format: typeof DOCUMENT_FORMAT;
  readonly version: 1;
  readonly brain: DirectorBrain;
  readonly director: unknown;
}

/**
 * Holds the director in the core: builds it over the world with the chosen brain, restores and
 * saves its state (instructions, theme, cadence, usage), applies the panel's commands and keeps a
 * view of it for the panel. It always starts paused, so launching the app never spends tokens.
 */
export class DirectorService {
  private director: Director | undefined;
  private brain: DirectorBrain = DEFAULT_BRAIN;
  private readonly model = new DirectorViewModel();
  private readonly listeners = new Set<(view: DirectorView) => void>();
  private cancelSave: (() => void) | undefined;
  private saveQueue: Promise<void> = Promise.resolve();

  constructor(private readonly deps: DirectorServiceDeps) {}

  /** @param world the started world; the director plans over it and listens to its events. */
  async start(world: DirectorWorld): Promise<void> {
    const saved = await this.load();
    this.brain = saved?.brain ?? DEFAULT_BRAIN;
    const director = new Director({ world, model: this.createModel(this.brain), clock: { now: this.deps.now }, scheduler: this.deps.scheduler });
    this.director = director;
    director.on((event) => this.onEvent(event));
    if (saved) {
      director.restore(saved.director);
    }
    // Whatever it was doing when the app closed, it waits for the user to press play.
    director.pause();
    this.emit();
  }

  async stop(): Promise<void> {
    this.cancelSave?.();
    this.cancelSave = undefined;
    if (this.director) {
      this.save();
      this.director.dispose();
    }
    await this.saveQueue;
  }

  setVisible(visible: boolean): void {
    this.director?.setVisible(visible);
  }

  view(): DirectorView {
    return this.model.build(this.requireDirector(), this.brain);
  }

  onUpdate(listener: (view: DirectorView) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  command(command: DirectorCommand): DirectorView {
    const director = this.requireDirector();
    switch (command.type) {
      case 'play':
        director.play();
        break;
      case 'pause':
        director.pause();
        break;
      case 'instruct':
        director.instruct(command.text);
        break;
      case 'remove-instruction':
        director.removeInstruction(command.id);
        break;
      case 'set-theme':
        director.setTheme(command.text);
        break;
      case 'set-cadence':
        // Follow-ups after progress stay quick, but never slower than the cadence itself.
        director.updateSettings({ cadenceMs: command.cadenceMs });
        break;
      case 'set-brain': {
        const brain = readBrain(command.brain);
        if (!brain) {
          this.model.message({ at: this.deps.now(), text: 'That brain setting is not valid. Check the address and model name.', tone: 'error' });
          break;
        }
        this.brain = brain;
        director.setModel(this.createModel(brain));
        this.model.message({ at: this.deps.now(), text: `Now planning with ${director.modelLabel}.`, tone: 'info' });
        break;
      }
    }
    this.scheduleSave();
    this.emit();
    return this.view();
  }

  private createModel(brain: DirectorBrain): DirectorModel {
    try {
      return this.deps.brains.create(brain);
    } catch (error) {
      this.deps.reportError('Could not set up the director brain; using the scripted planner', error);
      return this.deps.brains.create(DEFAULT_BRAIN);
    }
  }

  private onEvent(event: DirectorEvent): void {
    this.model.apply(event);
    switch (event.type) {
      case 'instructionAdded':
      case 'instructionRemoved':
      case 'instructionCompleted':
      case 'planApplied':
      case 'usage':
        this.scheduleSave();
        break;
      default:
        break;
    }
    this.emit();
  }

  private emit(): void {
    if (!this.director) {
      return;
    }
    const view = this.view();
    for (const listener of this.listeners) {
      listener(view);
    }
  }

  private async load(): Promise<SavedDocument | undefined> {
    try {
      const raw = await this.deps.store.load();
      if (typeof raw !== 'object' || raw === null) {
        return undefined;
      }
      const record = raw as Record<string, unknown>;
      if (record['format'] !== DOCUMENT_FORMAT || record['version'] !== 1) {
        return undefined;
      }
      return { format: DOCUMENT_FORMAT, version: 1, brain: readBrain(record['brain']) ?? DEFAULT_BRAIN, director: record['director'] };
    } catch (error) {
      this.deps.reportError('Could not read the saved director state; starting fresh', error);
      return undefined;
    }
  }

  private scheduleSave(): void {
    if (this.cancelSave) {
      return;
    }
    this.cancelSave = this.deps.scheduler.schedule(SAVE_DELAY_MS, () => {
      this.cancelSave = undefined;
      this.save();
    });
  }

  private save(): void {
    const director = this.director;
    if (!director) {
      return;
    }
    const document: SavedDocument = { format: DOCUMENT_FORMAT, version: 1, brain: this.brain, director: director.snapshot() };
    this.saveQueue = this.saveQueue
      .then(() => this.deps.store.save(document))
      .catch((error: unknown) => this.deps.reportError('Could not save the director state', error));
  }

  private requireDirector(): Director {
    if (!this.director) {
      throw new Error('The director has not been started');
    }
    return this.director;
  }
}
