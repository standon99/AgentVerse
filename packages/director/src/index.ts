// The director: the village's orchestrator. Turns the user's standing instructions and theme into
// villager intents through a cloud, local or scripted model behind one interface.

export { Director, MAX_INSTRUCTIONS, MAX_INSTRUCTION_LENGTH, MAX_THEME_LENGTH, SNAPSHOT_FORMAT, type DirectorDeps, type DirectorSnapshot } from './director.js';
export type { DirectorEvent, DirectorEventType, DirectorState, DirectorStatus, Instruction, LimitKind, PlanTrigger, SkipReason } from './events.js';
export { DEFAULT_SETTINGS, SETTING_BOUNDS, clampSettings, type DirectorSettings } from './settings.js';
export { freeVillagers, type DirectorWorld } from './director-world.js';

export type { DirectorModel, PlanRequest, PlanResult, PlanSituation, PlanFailureKind, InstructionView, IntentOutcome, PlacementOutcome } from './model/director-model.js';
export { AnthropicDirectorModel, DEFAULT_CLOUD_MODEL, describeError, type AnthropicDirectorModelOptions, type Effort, type MessagesClient } from './model/anthropic-director-model.js';
export { OpenAiCompatibleDirectorModel, LOCAL_PRESETS, type OpenAiCompatibleOptions, type ThinkingOff, type FetchLike } from './model/openai-compatible-director-model.js';
export { ScriptedDirectorModel } from './model/scripted-director-model.js';

export { buildPlanSchema, readPlanReply, describeIntent, describePlacement, MAX_PLACEMENTS, addUsage, totalTokens, NO_USAGE, type DirectorPlan, type PlanIntent, type PlanPlacement, type PlanTarget, type TokenUsage } from './plan.js';
export { buildPrompt, buildSystem, estimateTokens, type PromptInput, type BuiltPrompt } from './prompt/prompt-builder.js';
export { checkJsonSchema, portableSchema } from './schema/json-schema-check.js';
export { UsageMeter, DEFAULT_PRICES, type PriceTable, type ModelPrice, type UsageSnapshot, type MeterState } from './usage/usage-meter.js';
export { ManualTime, systemClock, timerScheduler, type Clock, type Scheduler, type Cancel } from './time.js';
