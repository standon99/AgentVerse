import type { SimEvent } from '@agentverse/sim';
import { freeVillagers, type DirectorWorld } from './director-world.js';
import type { DirectorEvent, DirectorState, DirectorStatus, Instruction, LimitKind, PlanTrigger, SkipReason } from './events.js';
import type { DirectorModel, IntentOutcome, PlacementOutcome, PlanFailureKind, PlanRequest, PlanResult } from './model/director-model.js';
import { buildPlanSchema, describeIntent, describePlacement, NO_USAGE, type DirectorPlan, type PlanIntent, type PlanPlacement } from './plan.js';
import { buildPrompt } from './prompt/prompt-builder.js';
import { clampSettings, DEFAULT_SETTINGS, type DirectorSettings } from './settings.js';
import type { Cancel, Clock, Scheduler } from './time.js';
import { DEFAULT_PRICES, nextUtcDay, UsageMeter, type MeterState, type PriceTable, type UsageSnapshot } from './usage/usage-meter.js';

export interface DirectorDeps {
  readonly world: DirectorWorld;
  readonly model: DirectorModel;
  readonly clock: Clock;
  readonly scheduler: Scheduler;
  readonly settings?: Partial<DirectorSettings>;
  readonly prices?: PriceTable;
}

export interface DirectorSnapshot {
  readonly format: typeof SNAPSHOT_FORMAT;
  readonly version: 1;
  readonly playing: boolean;
  readonly theme: string;
  readonly settings: DirectorSettings;
  readonly instructions: readonly Instruction[];
  readonly nextInstruction: number;
  readonly meter: MeterState;
}

export const SNAPSHOT_FORMAT = 'agent-village-director';

/** Bounds that keep the prompt small whatever the user types. */
export const MAX_INSTRUCTIONS = 8;
export const MAX_INSTRUCTION_LENGTH = 300;
export const MAX_THEME_LENGTH = 300;

/** Failures that will not fix themselves by asking again; wait for the user to change something. */
const STICKY_FAILURES: ReadonlySet<PlanFailureKind> = new Set(['no_key', 'auth', 'not_found', 'bad_request', 'refusal']);

/**
 * A refused intent is not sent again unchanged for this long, unless something that could change
 * the answer happens first: the villager finishes or loses a task, gets busy or free, or the user
 * edits the map or its protection.
 */
const REFUSAL_MEMORY_MS = 3 * 60_000;

/**
 * The orchestrator the app holds. It turns the user's standing instructions and theme into
 * villager intents by asking a `DirectorModel` for a plan, submits the plan through the world's
 * single validated entry point, and feeds the results back into the next prompt.
 *
 * It spends nothing when there is nothing to do: no call while off (`cadenceMs` null), paused or
 * hidden, with no free villager, or when nothing relevant changed since the last plan; and it stops at an hourly call
 * limit and a daily token budget, leaving villagers to the sim's scripted life. One request runs
 * at a time; anything that asks for a plan meanwhile is queued behind it. Nothing it does throws
 * into the host: failures become `error` events.
 */
export class Director {
  private readonly world: DirectorWorld;
  private readonly clock: Clock;
  private readonly scheduler: Scheduler;
  private readonly listeners = new Set<(event: DirectorEvent) => void>();
  private readonly unsubscribeWorld: () => void;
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
  private queued: PlanTrigger | null = null;
  /** Something relevant happened since the last plan. Starts true: nothing has been planned yet. */
  private dirty = true;
  private timer: { at: number; trigger: PlanTrigger; cancel: Cancel } | null = null;
  private lastCallAt: number | null = null;
  private lastLookAt: number | null = null;
  private limited: LimitKind | null = null;
  private lastOutcomes: IntentOutcome[] = [];
  private lastPlacements: PlacementOutcome[] = [];
  /** Results of director tasks since the last plan was requested. */
  private since: string[] = [];
  /** Director tasks still running, villager id to action id. */
  private readonly running = new Map<string, string>();
  private readonly refused = new Map<string, { message: string; villager: string; at: number }>();
  private lastStatus: DirectorStatus | null = null;

  constructor(deps: DirectorDeps) {
    this.world = deps.world;
    this.model = deps.model;
    this.clock = deps.clock;
    this.scheduler = deps.scheduler;
    this.prices = deps.prices ?? DEFAULT_PRICES;
    this.meter = new UsageMeter(this.prices);
    this.settingsValue = clampSettings(DEFAULT_SETTINGS, deps.settings ?? {});
    this.unsubscribeWorld = this.world.on((e) => this.onWorldEvent(e));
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
    this.armAt(this.soonest(), 'play');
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
    if (visible) this.armAt(this.soonest(), 'visible');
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
      this.queued = null;
      this.disarm();
    } else if (wasOff) {
      if (this.playing && this.visible) this.armAt(this.soonest(), 'cadence');
    } else if (this.active()) {
      this.disarm();
      this.armCadence();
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
    this.dirty = true;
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
    this.dirty = true;
    this.emit({ type: 'instructionAdded', at: now, instruction });
    // Off keeps the instruction on the list and does not ask the model. A later pace acts on it.
    if (this.settingsValue.cadenceMs === null) return instruction;
    if (!this.playing) this.skip('paused', 'Instruction saved. The director will act on it when you press play.');
    else if (!this.visible) this.skip('hidden', 'Instruction saved. The director will act on it when the village is shown again.');
    else if (this.inFlight !== null) this.queued = 'instruction';
    else this.armAt(now, 'instruction');
    return instruction;
  }

  instructions(): readonly Instruction[] {
    return [...this.book];
  }

  removeInstruction(id: string): boolean {
    const before = this.book.length;
    this.book = this.book.filter((i) => i.id !== id);
    if (this.book.length === before) return false;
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
    this.playing = false;
    this.disarm();
    this.unsubscribeWorld();
    this.listeners.clear();
  }

  // ---- Persistence --------------------------------------------------------------------------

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
    this.dirty = true;
    if (s.playing) this.play();
    else this.pause();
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

  /**
   * The next regular look comes a cadence after the last look (call or skip), so a skipped look
   * pushes the next one a full cadence out rather than re-firing at once.
   */
  private armCadence(): void {
    const cadence = this.settingsValue.cadenceMs;
    if (cadence === null) return;
    const now = this.clock.now();
    this.armAt(Math.max(now, (this.lastLookAt ?? now) + cadence), 'cadence');
  }

  /** Arms the single timer for `at`, unless it is already armed for something sooner. */
  private armAt(at: number, trigger: PlanTrigger): void {
    if (!this.active()) return;
    if (this.timer !== null && this.timer.at <= at) return;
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
    if (this.inFlight !== null) {
      this.queued ??= trigger;
      return;
    }
    const now = this.clock.now();
    this.lastLookAt = now;
    const limit = this.checkLimits(now);
    if (limit !== null) {
      this.armAt(limit.resumesAt, 'cadence');
      return;
    }
    if (freeVillagers(this.world).length === 0) {
      this.skip('no_free_villagers', 'Every villager is busy with the user\'s work or the user\'s tasks; nothing to assign.');
      this.armCadence();
      return;
    }
    if (!this.dirty) {
      this.skip('nothing_changed', 'Nothing relevant changed since the last plan.');
      this.armCadence();
      return;
    }
    const run = this.callModel(trigger, now);
    this.inFlight = run;
    this.refreshStatus();
    try {
      await run;
    } finally {
      this.inFlight = null;
    }
    this.armCadence();
    this.refreshStatus();
    const next = this.queued;
    this.queued = null;
    if (next !== null) await this.consider('queued');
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
    const done = this.clock.now();
    this.meter.record(done, model.priceKey, result.calls, result.usage);
    this.emit({ type: 'usage', at: done, meter: this.meter.snapshot(done) });
    if (!result.ok) {
      this.since = [...since, ...this.since];
      // Transient failures try again at the next cadence; the rest wait for a change.
      if (!STICKY_FAILURES.has(result.kind)) this.dirty = true;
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
    for (const [key, r] of this.refused) if (at - r.at >= REFUSAL_MEMORY_MS) this.refused.delete(key);
    const outcomes: IntentOutcome[] = [];
    const toSend: PlanIntent[] = [];
    for (const intent of plan.intents) {
      const earlier = this.refused.get(describeIntent(intent));
      if (earlier !== undefined) outcomes.push({ intent, status: 'repeat', message: `refused last time: ${earlier.message}` });
      else toSend.push(intent);
    }
    const placementOutcomes: PlacementOutcome[] = [];
    const placeNow: PlanPlacement[] = [];
    for (const placement of plan.placements) {
      const earlier = this.refused.get(describePlacement(placement));
      if (earlier !== undefined) placementOutcomes.push({ placement, status: 'repeat', message: `refused last time: ${earlier.message}` });
      else placeNow.push(placement);
    }
    const sent = toSend.length === 0 && placeNow.length === 0 ? { results: [], placements: [], errors: [] } : this.world.submitDirectorPlan({ intents: toSend, placements: placeNow });
    placeNow.forEach((placement, i) => {
      const r = sent.placements[i];
      if (r === undefined) placementOutcomes.push({ placement, status: 'rejected', code: 'unreadable', message: sent.errors.join('; ') || 'the world could not read this placement' });
      else if (r.accepted) placementOutcomes.push({ placement, status: 'accepted', message: [r.summary, ...r.advice].join(' ') });
      else {
        this.refused.set(describePlacement(placement), { message: r.reason, villager: '', at });
        placementOutcomes.push({ placement, status: 'rejected', code: r.code, message: r.reason });
      }
    });
    this.lastPlacements = placementOutcomes;
    toSend.forEach((intent, i) => {
      const r = sent.results[i];
      if (r === undefined) {
        outcomes.push({ intent, status: 'rejected', code: 'unreadable', message: sent.errors.join('; ') || 'the world could not read this intent' });
      } else if (r.accepted) {
        this.running.set(r.villagerId, r.actionId);
        outcomes.push({ intent, status: 'accepted', message: r.summary });
      } else {
        this.refused.set(describeIntent(intent), { message: r.reason, villager: intent.villager, at });
        outcomes.push({ intent, status: 'rejected', code: r.code, message: r.reason });
      }
    });
    this.lastOutcomes = outcomes;
    const completed: string[] = [];
    for (const id of plan.completed) {
      const instruction = this.book.find((i) => i.id === id);
      if (instruction === undefined) continue;
      this.book = this.book.filter((i) => i !== instruction);
      completed.push(id);
      this.emit({ type: 'instructionCompleted', at, instruction });
    }
    this.emit({ type: 'planApplied', at, note: plan.note, outcomes, placements: placementOutcomes, completed, usage });
  }

  // ---- Listening to the world ---------------------------------------------------------------

  private onWorldEvent(e: SimEvent): void {
    switch (e.type) {
      case 'actionFinished':
        if (e.source !== 'director') return;
        this.running.delete(e.villagerId);
        this.forgetRefusals(e.villagerId);
        this.since.push(e.summary);
        this.count(e.actionId);
        this.progressed();
        return;
      case 'taskEnded':
        if (this.running.get(e.villagerId) !== e.actionId) return;
        this.running.delete(e.villagerId);
        this.forgetRefusals(e.villagerId);
        this.since.push(`${e.villagerId}'s ${e.actionId} ${e.outcome}: ${e.reason}`);
        this.progressed();
        return;
      case 'villagerRemoved':
      case 'villagerBusyChanged':
        this.forgetRefusals(e.villagerId);
        this.dirty = true;
        return;
      case 'villagerAdded':
      case 'dayPhaseChanged':
      case 'weatherChanged':
        this.dirty = true;
        return;
      case 'placementAccepted':
        if (e.source !== 'director') {
          this.dirty = true;
          return;
        }
        this.count(`place:${e.placeable}`);
        // Things that appear at once (animals, hay bales) are built the moment they are placed.
        if (e.siteIds.length === 0) {
          this.count(`built:${e.placeable}`);
          this.progressed();
        }
        return;
      case 'siteCompleted':
        // A placement of the director's is fully built: count it, and move a standing goal on.
        if (e.placedBy !== 'director' || !e.placementDone) return;
        this.count(`built:${e.partOf}`);
        this.since.push(`${e.partOf.replace(/_/g, ' ')} finished at ${e.at.x},${e.at.y}`);
        this.progressed();
        return;
      case 'zoneChanged':
        this.forgetRefusals(null);
        this.dirty = true;
        return;
      case 'featureMoved':
      case 'customKindChanged':
        this.forgetRefusals(null);
        this.dirty = true;
        return;
      case 'featureChanged':
        if (e.by !== 'user') return;
        this.forgetRefusals(null);
        this.dirty = true;
        return;
      default:
        return;
    }
  }

  /** Adds one to a progress counter on every standing instruction. */
  private count(key: string): void {
    this.book = this.book.map((i) => ({ ...i, progress: { ...i.progress, [key]: (i.progress[key] ?? 0) + 1 } }));
  }

  /** Forgets remembered refusals for one villager, or all (null), after a change that may alter the answer. */
  private forgetRefusals(villagerId: string | null): void {
    for (const [key, r] of this.refused) if (villagerId === null || r.villager === villagerId) this.refused.delete(key);
  }

  /** A director task ended. With an instruction standing, plan the next step soon. */
  private progressed(): void {
    this.dirty = true;
    if (this.book.length > 0) this.armAt(this.soonest(), 'follow_up');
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
    if (last !== null && last.state === status.state && last.nextCheckAt === status.nextCheckAt && last.limit === status.limit && last.model === status.model) return;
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

function readSnapshot(raw: unknown): DirectorSnapshot | string {
  if (!isRecord(raw)) return 'not an object';
  if (raw['format'] !== SNAPSHOT_FORMAT) return 'not a director snapshot';
  if (raw['version'] !== 1) return `unsupported version ${String(raw['version'])}`;
  if (typeof raw['playing'] !== 'boolean' || typeof raw['theme'] !== 'string' || typeof raw['nextInstruction'] !== 'number') return 'missing fields';
  if (!isRecord(raw['settings']) || !isRecord(raw['meter']) || !Array.isArray(raw['instructions'])) return 'missing fields';
  for (const i of raw['instructions']) {
    if (!isRecord(i) || typeof i['id'] !== 'string' || typeof i['text'] !== 'string' || typeof i['createdAt'] !== 'number' || !isRecord(i['progress'])) return 'a bad instruction';
  }
  const m = raw['meter'];
  if (typeof m['calls'] !== 'number' || !isRecord(m['usage']) || typeof m['costUsd'] !== 'number' || typeof m['day'] !== 'string' || !Array.isArray(m['recentCalls'])) return 'a bad usage meter';
  return raw as unknown as DirectorSnapshot;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
