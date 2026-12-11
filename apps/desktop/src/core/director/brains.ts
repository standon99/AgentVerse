import { DEFAULT_OPENAI_MODEL, OPENAI_BASE_URL, type DirectorBrain } from '@agentverse/protocol';
import {
  AnthropicDirectorModel,
  DEFAULT_CLOUD_MODEL,
  LOCAL_PRESETS,
  NO_USAGE,
  OpenAiCompatibleDirectorModel,
  ScriptedDirectorModel,
  type DirectorModel,
  type PlanResult,
  type ThinkingOff,
} from '@agentverse/director';
import type { DirectorBrainFactory } from './director-service.js';

/** Everything works with no key and no network out of the box. */
export const DEFAULT_BRAIN: DirectorBrain = { kind: 'scripted' };

export { DEFAULT_CLOUD_MODEL };

const MAX_FIELD = 200;
const MODEL_ID = /^[A-Za-z0-9._:/@-]+$/;

/**
 * Checks a brain choice from outside (the panel, a saved file) and returns a clean copy, or
 * undefined when it is not usable. Only http and https endpoints are accepted for local models.
 */
export function readBrain(value: unknown): DirectorBrain | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  switch (record['kind']) {
    case 'scripted':
      return { kind: 'scripted' };
    case 'cloud': {
      const model = cleanModel(record['model']) ?? DEFAULT_CLOUD_MODEL;
      return { kind: 'cloud', model };
    }
    case 'openai':
      return { kind: 'openai', model: cleanModel(record['model']) ?? DEFAULT_OPENAI_MODEL };
    case 'local': {
      const model = cleanModel(record['model']);
      const baseUrl = cleanUrl(record['baseUrl']);
      return model && baseUrl ? { kind: 'local', baseUrl, model } : undefined;
    }
    default:
      return undefined;
  }
}

function cleanModel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const model = value.trim();
  return model.length > 0 && model.length <= MAX_FIELD && MODEL_ID.test(model) ? model : undefined;
}

function cleanUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_FIELD) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    // No credentials in the address: they would end up in the saved file.
    if (url.username || url.password) return undefined;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

/**
 * How to switch thinking off on a local server, guessed from its usual port: each popular
 * server spells it differently. Anything else gets Qwen's `/no_think` tag, which any server passes on.
 */
export function thinkingOffFor(baseUrl: string): ThinkingOff {
  for (const preset of Object.values(LOCAL_PRESETS)) {
    if (new URL(preset.baseUrl).port === safePort(baseUrl)) {
      return preset.thinkingOff;
    }
  }
  return 'no_think_tag';
}

function safePort(baseUrl: string): string {
  try {
    return new URL(baseUrl).port;
  } catch {
    return '';
  }
}

/** The real brains: Claude with the stored key, or a local server. Used by the desktop app. */
export class StandardBrainFactory implements DirectorBrainFactory {
  /** @param getApiKey the same read path the agent runtime uses; called per request, never cached. */
  constructor(
    private readonly getApiKey: () => Promise<string | undefined>,
    private readonly getOpenAiKey: () => Promise<string | undefined> = async () => undefined,
  ) {}

  create(brain: DirectorBrain): DirectorModel {
    switch (brain.kind) {
      case 'scripted':
        return new ScriptedDirectorModel();
      case 'cloud':
        return new AnthropicDirectorModel({ getApiKey: this.getApiKey, model: brain.model });
      case 'openai':
        return new OpenAiCompatibleDirectorModel({ baseUrl: OPENAI_BASE_URL, model: brain.model, openAi: true, getApiKey: this.getOpenAiKey });
      case 'local':
        return new OpenAiCompatibleDirectorModel({ baseUrl: brain.baseUrl, model: brain.model, thinkingOff: thinkingOffFor(brain.baseUrl) });
    }
  }
}

/**
 * The browser preview has no key and its page may not reach other servers, so only the scripted
 * planner really plans; the other choices explain why they cannot.
 */
export class PreviewBrainFactory implements DirectorBrainFactory {
  create(brain: DirectorBrain): DirectorModel {
    if (brain.kind === 'scripted') {
      return new ScriptedDirectorModel();
    }
    const label = brain.kind === 'local' ? `local ${brain.model}` : brain.model;
    return new UnavailableModel(label, `The browser preview cannot use ${brain.kind === 'cloud' ? 'Claude' : brain.kind === 'openai' ? 'OpenAI' : 'a local server'}. Run the desktop app, or switch to the scripted planner.`);
  }
}

/** A brain that always explains why it cannot plan. Costs nothing. */
class UnavailableModel implements DirectorModel {
  readonly priceKey = 'scripted';

  constructor(
    readonly label: string,
    private readonly reason: string,
  ) {}

  plan(): Promise<PlanResult> {
    return Promise.resolve({ ok: false, kind: 'bad_request', message: this.reason, usage: NO_USAGE, calls: 0 });
  }
}
