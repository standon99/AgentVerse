/** Providers that use an API key stored on this computer. */
export type KeyProvider = 'anthropic' | 'openai';

/** Providers with a model picker. */
export type ModelProvider = 'claude' | 'openai' | 'local';

/** A model and its display name. */
export interface ModelChoice {
  readonly id: string;
  readonly label: string;
}

/** A list request. Only local models use a base URL. */
export interface ModelListRequest {
  readonly provider: ModelProvider;
  readonly baseUrl?: string;
  readonly refresh?: boolean;
}

/** Model choices and a short explanation of their source. */
export interface ModelList {
  readonly models: readonly ModelChoice[];
  readonly status: string;
}

/** Claude model identifiers shared by defaults, prices and model pickers. */
export const claudeModelIds = {
  fable: 'claude-fable-5-2',
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-5-5',
} as const;

/** Claude choices available offline. */
export const CLAUDE_MODEL_CHOICES: readonly ModelChoice[] = [
  { id: claudeModelIds.fable, label: 'Claude Fable 5.2' },
  { id: claudeModelIds.opus, label: 'Claude Opus 5.5' },
  { id: claudeModelIds.sonnet, label: 'Claude Sonnet 5.5' },
  { id: claudeModelIds.haiku, label: 'Claude Haiku 5.5' },
];

/** OpenAI choices available offline, newest family first. */
export const OPENAI_MODEL_CHOICES = [
  { id: 'gpt-5.2', label: 'GPT-5.2' },
  { id: 'gpt-5-mini', label: 'GPT-5 mini' },
  { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
] as const;

/** Default GPT model for a new conversation or planner. */
export const DEFAULT_OPENAI_MODEL = OPENAI_MODEL_CHOICES[1].id;

/** Base address used by OpenAI chat and model listing. */
export const OPENAI_BASE_URL = 'https://api.openai.com/v1';
