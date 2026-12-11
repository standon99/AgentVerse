import { freeVillagers, type DirectorWorld } from './director-world.js';
import type { DirectorEvent, DirectorState, DirectorStatus, Instruction, LimitKind, PlanTrigger, SkipReason } from './events.js';
import type { DirectorModel, IntentOutcome, PlacementOutcome, PlanFailureKind, PlanRequest, PlanResult } from './model/director-model.js';
import { buildPlanSchema, NO_USAGE, type DirectorPlan } from './plan.js';
import { buildPrompt } from './prompt/prompt-builder.js';
import { blocksPlan, isPlanRecall, nextRecall, resolveRecall, retryAt, updateStalledCalls } from './recall.js';
import { clampSettings, DEFAULT_SETTINGS, type DirectorSettings } from './settings.js';
import { PlanWork } from './plan-work.js';
import { readSnapshot, SNAPSHOT_FORMAT, type DirectorSnapshot } from './snapshot.js';
import { submitPlan, type Refusals } from './submit-plan.js';
import type { Cancel, Clock, Scheduler } from './time.js';
import { DEFAULT_PRICES, nextUtcDay, UsageMeter, type PriceTable, type UsageSnapshot } from './usage/usage-meter.js';

import { handleWorldEvent } from './world-events.js';

export { SNAPSHOT_FORMAT, type DirectorSnapshot } from './snapshot.js';

export interface DirectorDeps {
  readonly world: DirectorWorld;
  readonly model: DirectorModel;
  readonly clock: Clock;
  readonly scheduler: Scheduler;
  readonly settings?: Partial<DirectorSettings>;
  readonly prices?: PriceTable;
}

/** Bounds that keep the prompt small whatever the user types. */
export const MAX_INSTRUCTIONS = 8;
export const MAX_INSTRUCTION_LENGTH = 300;
export const MAX_THEME_LENGTH = 300;

/** Failures that will not fix themselves by asking again; wait for the user to change something. */
const STICKY_FAILURES: ReadonlySet<PlanFailureKind> = new Set(['no_key', 'auth', 'not_found', 'bad_request', 'refusal']);

/**
 * The orchestrator the app holds. It turns the user's standing instructions and theme into
 * villager intents by asking a `DirectorModel` for a plan, submits the plan through the world's
 * single validated entry point, and feeds the results back into the next prompt.
 *
 * It normally waits for villagers to carry out the last plan. With a standing instruction,
 * `plan_done` follows completed work, `plan_stalled` checks on waiting construction, and
 * `retry` gives a fruitless plan or transient failure another chance. These recalls share
 * a timer with regular cadence looks, but their deadlines are separate from the cadence.
 * A new instruction can interrupt the wait, and a cadence look can after the patience limit.
 *
 * It spends nothing when off (`cadenceMs` null), paused or hidden, with no free villager,
 * or when a regular look finds nothing relevant changed since the last plan. It stops at an
 * hourly call limit and a daily token budget, leaving villagers to the sim's scripted life.
 * One request runs at a time; new instructions received meanwhile are queued behind it.
 * Nothing it does throws into the host: failures become `error` events.
 */
export class Director {
  private world: DirectorWorld;
  private readonly clock: Clock;
  private readonly scheduler: Scheduler;
  private readonly listeners = new Set<(event: DirectorEvent) => void>();
  private unsubscribeWorld: () => void;
  private meter: UsageMeter;
  private readonly prices: PriceTable;
  private model: DirectorModel;
  private settingsValue: DirectorSettings;
  private theme = '';
  private book: Instruction[] = [];
  private nextInstruction = 1;
  private playing = false;
  private visible = true;
  private inFlight: Promise<void> | null = null;
  /** Whether an instruction arrived during the active request. */
  private queued = false;
  /** Invalidates responses from before a restore or disposal. */
  private worldRevision = 0;
  /** Something relevant happened since the last plan. Starts true: nothing has been planned yet. */
  private dirty = true;
  private timer: { at: number; trigger: PlanTrigger; cancel: Cancel } | null = null;
  private lastCallAt: number | null = null;
  /** Deadline of the next regular look, independent of plan recalls. */
  private cadenceAt: number | null = null;
  /** Time when looks can resume after a usage limit. */
  private limitUntil = 0;
  /** When pending work began, for the regular look's patience limit. */
  private appliedAt: number | null = null;
  /** Time from which the next stall wait is measured. */
  private progressAt = 0;
  /** Number of consecutive stalled recalls that reached the model, capped at the longest wait. */
  private stalledCalls = 0;
  /** Whether completed work can prompt a recall for a standing instruction. */
  private finished = false;
  /** Deadline for another attempt after a fruitless plan or transient failure. */
  private retryDue: number | null = null;
  /** Retries made since the last relevant change or accepted work. */
  private retryAttempts = 0;
  /** Tracks director tasks and construction still in progress. */
  private work = new PlanWork();
  private limited: LimitKind | null = null;
  private lastOutcomes: IntentOutcome[] = [];
  private lastPlacements: PlacementOutcome[] = [];
  /** Results of director tasks since the last plan was requested. */
  private since: string[] = [];
  private readonly refused: Refusals = new Map();
  private lastStatus: DirectorStatus | null = null;

  constructor(deps: DirectorDeps) {
    this.world = deps.world;
    this.model = deps.model;
    this.clock = deps.clock;
    this.scheduler = deps.scheduler;
    this.prices = deps.prices ?? DEFAULT_PRICES;
    this.meter = new UsageMeter(this.prices);
    this.settingsValue = clampSettings(DEFAULT_SETTINGS, deps.settings ?? {});
    this.reconcile();
    this.unsubscribeWorld = this.listenToWorld();
  }

  private listenToWorld(): () => void {
    return this.world.on((event) => {
      if (event.type === 'mapChanged') {
        const saved = this.snapshot();
        this.unsubscribeWorld();
        this.world = event.world;
        this.unsubscribeWorld = this.listenToWorld();
        this.lastOutcomes = [];
        this.lastPlacements = [];
        this.dirty = true;
        this.retryAttempts = 0;
        this.restore(saved);
        return;
      }
      handleWorldEvent(event, this.work, {
        markDirty: () => {
          this.dirty = true;
        },
        changed: () => this.changed(),
        remember: (summary) => {
          this.since.push(summary);
        },
        count: (key) => this.count(key),
        forgetRefusals: (id) => this.forgetRefusals(id),
        progressed: () => this.progressed(),
        instantPlacement: () => {
          this.progressAt = this.clock.now();
          this.stalledCalls = updateStalledCalls(this.stalledCalls, 'progress');
          if (this.work.pending) this.scheduleRecall();
        },
        siteEnded: (placement, site, done, completed) => this.siteEnded(placement, site, done, completed),
      });
    });
  }

  // ---- Events -------------------------------------------------------------------------------

  /** Subscribes to director events. Returns an unsubscribe function. */
  on(listener: (event: DirectorEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // ---- Play, pause, visibility, settings ----------------------------------------------------

  play(): void {
    // Off still remembers play: the panel button is disabled, but restore and a later pace need the flag.
    if (this.playing) return;
    this.playing = true;
    this.scheduleLook(this.soonest(), 'play');
    this.refreshStatus();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.disarm();
    this.refreshStatus();
  }

  /** While the village is not shown, the director makes no calls at all. */
  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    if (visible) this.scheduleLook(this.soonest(), 'visible');
    else this.disarm();
    this.refreshStatus();
  }

  status(): DirectorStatus {
    return {
      state: this.state(),
      playing: this.playing,
      visible: this.visible,
      model: this.model.label,
      nextCheckAt: this.active() ? (this.timer?.at ?? null) : null,
      runningTasks: this.work.running.size,
      buildingPlacements: this.work.placements.size,
      limit: this.limited,
    };
  }

  settings(): DirectorSettings {
    return this.settingsValue;
  }

  /** Changes settings; values outside their bounds are clamped. Null cadence turns the loop off. */
  updateSettings(change: Partial<DirectorSettings>): DirectorSettings {
    const wasOff = this.settingsValue.cadenceMs === null;
    this.settingsValue = clampSettings(this.settingsValue, change);
    const nowOff = this.settingsValue.cadenceMs === null;
    if (nowOff) {
      // Drop anything waiting to call the model. The playing flag is left as it was.
      this.queued = false;
      this.disarm();
    } else if (wasOff) {
      this.cadenceAt = this.soonest();
      if (this.playing && this.visible) this.scheduleLook(this.soonest(), 'cadence');
    } else if (this.active() && this.settingsValue.cadenceMs !== null) {
      this.cadenceAt = this.clock.now() + this.settingsValue.cadenceMs;
      this.scheduleRecall();
    }
    this.refreshStatus();
    return this.settingsValue;
  }

  /** Swaps the planning backend (cloud, local or scripted); the next call uses it. */
  setModel(model: DirectorModel): void {
    this.model = model;
    this.refreshStatus();
  }

  get modelLabel(): string {
    return this.model.label;
  }

  // ---- Theme and standing instructions ------------------------------------------------------

  /** Free text such as "a quiet medieval village", included in every request. */
  setTheme(text: string): void {
    const theme = text.trim().slice(0, MAX_THEME_LENGTH);
    if (theme === this.theme) return;
    this.theme = theme;
    this.changed();
  }

  getTheme(): string {
    return this.theme;
  }

  /**
   * Adds a standing instruction and plans promptly rather than at the next cadence. It stays
   * until the director reports it complete or the user removes it. Returns null (with an `error`
   * event) for empty text or when too many are already standing.
   */
  instruct(text: string): Instruction | null {
    const now = this.clock.now();
    const clean = text.trim().replace(/\s+/g, ' ').slice(0, MAX_INSTRUCTION_LENGTH);
    if (clean === '') {
      this.emit({ type: 'error', at: now, kind: 'input', message: 'An instruction needs some text.' });
      return null;
    }
    if (this.book.length >= MAX_INSTRUCTIONS) {
      this.emit({ type: 'error', at: now, kind: 'input', message: `There are already ${MAX_INSTRUCTIONS} standing instructions. Remove one first.` });
      return null;
    }
    const instruction: Instruction = { id: `i${this.nextInstruction++}`, text: clean, createdAt: now, progress: {} };
    this.book.push(instruction);
    this.changed();
    if (this.stalledCalls > 0) this.progressAt = now;
    this.stalledCalls = updateStalledCalls(this.stalledCalls, 'instruction');
    this.retryDue = null;
    this.emit({ type: 'instructionAdded', at: now, instruction });
    // Off keeps the instruction on the list and does not ask the model. A later pace acts on it.
    if (this.settingsValue.cadenceMs === null) return instruction;
    if (!this.playing) this.skip('paused', 'Instruction saved. The director will act on it when you press play.');
    else if (!this.visible) this.skip('hidden', 'Instruction saved. The director will act on it when the village is shown again.');
    else if (this.inFlight !== null) this.queued = true;
    else this.scheduleLook(now, 'instruction');
    return instruction;
  }

  instructions(): readonly Instruction[] {
    return [...this.book];
  }

  removeInstruction(id: string): boolean {
    const before = this.book.length;
    this.book = this.book.filter((i) => i.id !== id);
    if (this.book.length === before) return false;
    this.scheduleRecall();
    this.emit({ type: 'instructionRemoved', at: this.clock.now(), id });
    return true;
  }

  clearInstructions(): void {
    for (const i of [...this.book]) this.removeInstruction(i.id);
  }

  // ---- Usage --------------------------------------------------------------------------------

  usage(): UsageSnapshot {
    return this.meter.snapshot(this.clock.now());
  }

  /** Resolves once no request is running or queued. For hosts shutting down, demos and tests. */
  async settle(): Promise<void> {
    while (this.inFlight !== null) await this.inFlight;
  }

  /** Stops timers and stops listening to the world. */
  dispose(): void {
    this.worldRevision++;
    this.playing = false;
    this.queued = false;
    this.disarm();
    this.unsubscribeWorld();
    this.listeners.clear();
  }

  // ---- Persistence --------------------------------------------------------------------------

  /** Captures settings, instructions and usage for saving. */
  snapshot(): DirectorSnapshot {
    return {
      format: SNAPSHOT_FORMAT,
      version: 1,
      playing: this.playing,
      theme: this.theme,
      settings: this.settingsValue,
      instructions: this.book.map((i) => ({ ...i, progress: { ...i.progress } })),
      nextInstruction: this.nextInstruction,
      meter: this.meter.state(),
    };
  }

  /** Restores `snapshot()` output. Bad input leaves the director unchanged and reports an `error`. */
  restore(raw: unknown): boolean {
    const s = readSnapshot(raw);
    if (typeof s === 'string') {
      this.emit({ type: 'error', at: this.clock.now(), kind: 'restore', message: `Could not restore the director: ${s}` });
      return false;
    }
    this.theme = s.theme.slice(0, MAX_THEME_LENGTH);
    this.settingsValue = clampSettings(DEFAULT_SETTINGS, s.settings);
    this.book = s.instructions.slice(0, MAX_INSTRUCTIONS).map((i) => ({ ...i, progress: { ...i.progress } }));
    this.nextInstruction = s.nextInstruction;
    this.meter = new UsageMeter(this.prices, s.meter);
    this.disarm();
    this.worldRevision++;
    this.work = new PlanWork();
    this.retryDue = null;
    this.cadenceAt = null;
    this.appliedAt = null;
    this.stalledCalls = 0;
    this.finished = false;
    this.limitUntil = 0;
    this.queued = false;
    this.lastCallAt = null;
    this.limited = null;
    this.since = [];
    this.refused.clear();
    this.changed();
    this.reconcile();
    this.playing = false;
    if (s.playing) this.play();
    this.refreshStatus();
    return true;
  }

  // ---- Scheduling ---------------------------------------------------------------------------

  private active(): boolean {
    return this.settingsValue.cadenceMs !== null && this.playing && this.visible;
  }

  /** Now, or when the follow-up gap since the last call has passed. */
  private soonest(): number {
    const now = this.clock.now();
    return this.lastCallAt === null ? now : Math.max(now, this.lastCallAt + this.settingsValue.followUpGapMs);
  }

  /** Schedules the next look, preserving any pending instruction, play or visibility look. */
  private scheduleRecall(): void {
    if (!this.active() || this.inFlight !== null || this.timer?.trigger === 'instruction' ||
        this.timer?.trigger === 'play' || this.timer?.trigger === 'visible') {
      this.refreshStatus();
      return;
    }
    const next = this.recall();
    this.scheduleLook(Math.max(next.at, this.limitUntil), next.trigger);
    this.refreshStatus();
  }

  /** Chooses between the regular cadence and the next eligible plan recall. */
  private recall() {
    return nextRecall({
      cadenceAt: this.cadenceAt ?? this.clock.now() + (this.settingsValue.cadenceMs ?? 0),
      soonest: this.soonest(), standing: this.book.length > 0,
      tasks: this.work.running.size, placements: this.work.placements.size, progressAt: this.progressAt,
      stalledCalls: this.stalledCalls, finished: this.finished, retryAt: this.retryDue,
    });
  }

  /** Arms or replaces the single timer for the chosen deadline and trigger. */
  private scheduleLook(at: number, trigger: PlanTrigger): void {
    if (!this.active() || (this.timer?.at === at && this.timer.trigger === trigger)) return;
    this.timer?.cancel();
    const cancel = this.scheduler.schedule(at - this.clock.now(), () => {
      this.timer = null;
      void this.consider(trigger);
    });
    this.timer = { at, trigger, cancel };
    this.refreshStatus();
  }

  private disarm(): void {
    this.timer?.cancel();
    this.timer = null;
  }

  /** Decides whether to call the model now, and does. Never throws. */
  private async consider(trigger: PlanTrigger): Promise<void> {
    try {
      await this.considerUnsafe(trigger);
    } catch (error) {
      this.emit({ type: 'error', at: this.clock.now(), kind: 'unknown', message: `The director hit an unexpected problem: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  private async considerUnsafe(trigger: PlanTrigger): Promise<void> {
    // Off never reaches the model, even if a timer or a queued trigger was already in hand.
    if (this.settingsValue.cadenceMs === null || !this.active()) return;
    if (this.inFlight !== null) return;
    const now = this.clock.now();
    this.reconcile();
    const due = resolveRecall(trigger, this.recall(), now);
    if (due === null) {
      this.scheduleRecall();
      return;
    }
    trigger = due;
    // The next regular look comes a cadence after the last regular look (call or skip), so a
    // skipped regular look pushes the next one a full cadence out rather than re-firing at once.
    if (this.cadenceAt === null || this.cadenceAt <= now || trigger === 'play' || trigger === 'visible') {
      this.cadenceAt = now + this.settingsValue.cadenceMs;
    }
    const limit = this.checkLimits(now);
    this.limitUntil = limit?.resumesAt ?? 0;
    if (limit !== null) {
      this.scheduleRecall();
      return;
    }
    if (trigger === 'plan_done') this.finished = false;
    // Move past a due stall deadline even if no villager is free to act.
    if (trigger === 'plan_stalled') this.progressAt = now;
    // Consume a due retry so a skipped look cannot fire it again immediately.
    if (trigger === 'retry') this.retryDue = null;
    if (blocksPlan(trigger, this.appliedAt, now)) {
      this.skip('plan_in_progress', 'Villagers are still carrying out the last plan.');
      this.scheduleRecall();
      return;
    }
    if (freeVillagers(this.world).length === 0) {
      this.skip('no_free_villagers', "Every villager is busy with the user's work or the user's tasks; nothing to assign.");
      this.scheduleRecall();
      return;
    }
    const earlyCadence = trigger === 'cadence' && this.finished && this.book.length > 0;
    if ((!this.dirty || earlyCadence) && !isPlanRecall(trigger)) {
      this.skip('nothing_changed', 'Nothing relevant changed since the last plan.');
      this.scheduleRecall();
      return;
    }
    // Increase the stall wait only for a look that reaches the model.
    if (trigger === 'plan_stalled') this.stalledCalls = updateStalledCalls(this.stalledCalls, trigger);
    // Count retries that reach the model. Other calls supersede a pending retry.
    if (trigger === 'retry') this.retryAttempts++;
    else this.retryDue = null;
    this.finished = false;
    const run = this.callModel(trigger, now);
    this.inFlight = run;
    this.refreshStatus();
    try {
      await run;
    } finally {
      this.inFlight = null;
    }
    if (!this.queued) {
      this.scheduleRecall();
      return;
    }
    this.queued = false;
    this.disarm();
    await this.consider('queued');
  }

  private checkLimits(now: number): { resumesAt: number } | null {
    const s = this.settingsValue;
    let hit: { kind: LimitKind; resumesAt: number; message: string } | null = null;
    if (this.meter.callsInLastHour(now) >= s.maxCallsPerHour) {
      const resumesAt = this.meter.hourlyWindowFreesAt(now);
      hit = { kind: 'calls_per_hour', resumesAt, message: `The director made ${s.maxCallsPerHour} calls in the last hour, its limit. Villagers follow their own scripted life until it resumes.` };
    } else if (this.meter.tokensToday(now) >= s.dailyTokenBudget) {
      hit = { kind: 'daily_tokens', resumesAt: nextUtcDay(now), message: `The director used its daily budget of ${s.dailyTokenBudget.toLocaleString('en')} tokens. Villagers follow their own scripted life until tomorrow (UTC).` };
    }
    if (hit === null) {
      if (this.limited !== null) {
        this.limited = null;
        this.refreshStatus();
      }
      return null;
    }
    if (this.limited !== hit.kind) {
      this.limited = hit.kind;
      this.emit({ type: 'limitReached', at: now, limit: hit.kind, resumesAt: hit.resumesAt, message: hit.message });
      this.refreshStatus();
    }
    return { resumesAt: hit.resumesAt };
  }

  // ---- One planning round -------------------------------------------------------------------

  private async callModel(trigger: PlanTrigger, now: number): Promise<void> {
    const revision = this.worldRevision;
    const request: PlanRequest = this.buildRequest();
    const since = this.since;
    this.since = [];
    this.dirty = false;
    this.lastCallAt = now;
    this.emit({ type: 'planRequested', at: now, trigger, model: this.model.label, promptChars: { system: request.system.length, context: request.context.length } });
    const model = this.model;
    let result: PlanResult;
    try {
      result = await model.plan(request);
    } catch (error) {
      // Models promise not to reject; a host-supplied one might.
      result = { ok: false, kind: 'unknown', message: error instanceof Error ? error.message : String(error), usage: NO_USAGE, calls: 1 };
    }
    if (revision !== this.worldRevision) return;
    const done = this.clock.now();
    this.meter.record(done, model.priceKey, result.calls, result.usage);
    this.emit({ type: 'usage', at: done, meter: this.meter.snapshot(done) });
    if (!result.ok) {
      this.since = [...since, ...this.since];
      // Give transient failures a bounded retry. Sticky failures wait for a change.
      if (!STICKY_FAILURES.has(result.kind)) {
        this.retryDue = retryAt(done, this.retryAttempts);
        // Leave ordinary cadence available without a standing goal or a retry left.
        if (this.book.length === 0 || this.retryDue === null) this.dirty = true;
      }
      this.emit({ type: 'error', at: done, kind: result.kind, message: result.message });
      return;
    }
    this.apply(result.plan, result.usage, done);
  }

  private buildRequest(): PlanRequest {
    const description = this.world.describeActions();
    const placeables = this.world.describePlaceables();
    const instructions = this.book.map((i) => ({ id: i.id, text: i.text, progress: i.progress }));
    const prompt = buildPrompt({
      description,
      placeables,
      theme: this.theme,
      instructions,
      lastOutcomes: this.lastOutcomes,
      lastPlacements: this.lastPlacements,
      since: this.since,
      digest: this.world.digest(),
    });
    return {
      system: prompt.system,
      context: prompt.context,
      schema: buildPlanSchema(description.intentSchema, placeables.placementSchema),
      situation: {
        theme: this.theme,
        instructions,
        villagers: this.world.villagers(),
        landmarks: this.world.landmarks().map((l) => ({ id: l.id, kind: l.kind, center: l.center })),
        lastOutcomes: this.lastOutcomes,
        lastPlacements: this.lastPlacements,
        placeables: placeables.placeables.map((p) => ({ id: p.id, forms: p.where })),
      },
    };
  }

  private apply(plan: DirectorPlan, usage: PlanResult['usage'], at: number): void {
    const { outcomes, placementOutcomes } = submitPlan(this.world, this.refused, plan, at, (villager, action) => {
      this.work.running.set(villager, action);
    });
    this.lastPlacements = placementOutcomes;
    this.lastOutcomes = outcomes;
    const completed: string[] = [];
    for (const id of plan.completed) {
      const instruction = this.book.find((i) => i.id === id);
      if (instruction === undefined) continue;
      this.book = this.book.filter((i) => i !== instruction);
      completed.push(id);
      this.emit({ type: 'instructionCompleted', at, instruction });
    }
    const results = [...outcomes, ...placementOutcomes];
    // Accepted work clears retries and can be followed until it finishes.
    if (results.some((outcome) => outcome.status === 'accepted')) {
      this.retryAttempts = 0;
      this.retryDue = null;
      if (this.work.pending) {
        this.progressAt = at;
        this.appliedAt = at;
      } else {
        this.finished = true;
      }
      this.dirty = true;
    } else if (results.length === 0 || results.some((outcome) => outcome.status !== 'repeat')) {
      // Give a fruitless plan a bounded retry. A plan of remembered refusals waits for a change.
      this.retryDue = retryAt(at, this.retryAttempts);
    }
    this.emit({ type: 'planApplied', at, note: plan.note, outcomes, placements: placementOutcomes, completed, usage });
  }

  // ---- Listening to the world ---------------------------------------------------------------

  /** Adds one to a progress counter on every standing instruction. */
  private count(key: string): void {
    this.book = this.book.map((i) => ({ ...i, progress: { ...i.progress, [key]: (i.progress[key] ?? 0) + 1 } }));
  }

  /** Forgets remembered refusals for one villager, or all (null), after a change that may alter the answer. */
  private forgetRefusals(villagerId: string | null): void {
    for (const [key, r] of this.refused) if (villagerId === null || r.villager === villagerId) this.refused.delete(key);
  }

  /** Marks the world or instructions as changed and renews the retry allowance. */
  private changed(): void {
    this.dirty = true;
    this.retryAttempts = 0;
  }

  /** Updates the progress time and enables a completion recall when the last work ends. */
  private progressed(schedule = true, resetStall = true): void {
    this.changed();
    if (resetStall) this.stalledCalls = updateStalledCalls(this.stalledCalls, 'progress');
    this.progressAt = this.clock.now();
    if (!this.work.pending && this.appliedAt !== null) {
      this.appliedAt = null;
      this.retryDue = null;
      this.finished = this.book.length > 0;
    }
    if (schedule) this.scheduleRecall();
  }

  /** Records completion or removal of a tracked construction site. */
  private siteEnded(placement: string, site: string, done = false, completed = false): void {
    if (this.work.endSite(placement, site, done)) this.progressed(true, completed);
  }

  /** Checks tracked work against the world and updates timing for work found or ended. */
  private reconcile(): void {
    const progressed = this.work.reconcile(this.world);
    if (this.work.pending && this.appliedAt === null) {
      this.progressAt = this.clock.now();
      this.appliedAt = this.progressAt;
    }
    if (progressed) this.progressed(false);
  }

  // ---- Reporting ----------------------------------------------------------------------------

  private skip(reason: SkipReason, message: string): void {
    this.emit({ type: 'skipped', at: this.clock.now(), reason, message });
  }

  private state(): DirectorState {
    if (this.settingsValue.cadenceMs === null) return 'off';
    if (!this.playing) return 'paused';
    if (!this.visible) return 'hidden';
    if (this.inFlight !== null) return 'planning';
    if (this.limited !== null) return 'limited';
    return 'waiting';
  }

  private refreshStatus(): void {
    const status = this.status();
    const last = this.lastStatus;
    if (last !== null && last.state === status.state && last.nextCheckAt === status.nextCheckAt && last.limit === status.limit && last.model === status.model &&
        last.runningTasks === status.runningTasks && last.buildingPlacements === status.buildingPlacements) return;
    this.lastStatus = status;
    this.emit({ type: 'statusChanged', at: this.clock.now(), status });
  }

  private emit(event: DirectorEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // A broken UI listener must not stop the director.
      }
    }
  }
}
