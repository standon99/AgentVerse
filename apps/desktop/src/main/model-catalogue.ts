import {
  CLAUDE_MODEL_CHOICES, OPENAI_BASE_URL, OPENAI_MODEL_CHOICES,
  type KeyProvider, type ModelChoice, type ModelList, type ModelListRequest, type ModelProvider,
} from '@agentverse/protocol';

function localEndpoint(address: string): string {
  const url = new URL(address);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
  return url.href.replace(/\/+$/, '') + '/models';
}

function modelChoices(payload: unknown, provider: ModelProvider, key?: string): ModelChoice[] {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) throw new Error();
  const choices: ModelChoice[] = [];
  for (const entry of data) {
    const id: unknown = entry?.id;
    const label: unknown = provider === 'claude' ? entry?.display_name : undefined;
    if (typeof id !== 'string' || !id || (key && id.includes(key))) continue;
    if (provider === 'openai' && (!/^(gpt-|o[1-9](?:-|$))/i.test(id) || /audio|realtime|image|embedding|speech|moderation|transcri|tts|search|instruct|codex|-(?:pro)(?:-|$)/i.test(id))) continue;
    choices.push({ id, label: typeof label === 'string' && !(key && label.includes(key)) ? label : id });
  }
  if (provider === 'openai') choices.sort((first, second) =>
    Number(second.id.startsWith('gpt-')) - Number(first.id.startsWith('gpt-'))
    || second.id.localeCompare(first.id, 'en', { numeric: true }));
  return choices;
}

/** Lists provider models in the main process and keeps short-lived results. */
export class ModelCatalogue {
  private readonly cache = new Map<string, { readonly expires: number; readonly result: ModelList }>();
  private revision = 0;

  constructor(
    private readonly getKey: (provider: KeyProvider) => Promise<string | undefined>,
    private readonly fetchRequest: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  invalidate(provider: KeyProvider): void {
    this.revision++;
    this.cache.delete(provider === 'anthropic' ? 'claude' : 'openai');
  }

  async list({ provider, baseUrl, refresh }: ModelListRequest): Promise<ModelList> {
    const address = baseUrl?.trim() ?? '';
    const cacheKey = provider === 'local' ? 'local:' + address : provider;
    const cached = this.cache.get(cacheKey);
    if (!refresh && cached && cached.expires > this.now()) return cached.result;
    const revision = this.revision;
    const result = await this.load(provider, address);
    if (this.revision === revision) this.cache.set(cacheKey, { expires: this.now() + 300_000, result });
    return result;
  }

  private async load(provider: ModelProvider, address: string): Promise<ModelList> {
    const models = provider === 'claude' ? CLAUDE_MODEL_CHOICES : provider === 'openai' ? OPENAI_MODEL_CHOICES : [];
    const headers: Record<string, string> = {};
    let key: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error());
      }, 5_000);
    });
    try {
      if (provider !== 'local') {
        key = await Promise.race([this.getKey(provider === 'claude' ? 'anthropic' : 'openai'), timeout]);
        if (!key) return { models, status: 'Built-in models. Add an API key to see more.' };
        if (provider === 'claude') {
          headers['x-api-key'] = key;
          headers['anthropic-version'] = '2023-06-01';
        } else {
          headers['authorization'] = 'Bearer ' + key;
        }
      }
      const url = provider === 'local' ? localEndpoint(address) : provider === 'claude' ? 'https://api.anthropic.com/v1/models' : OPENAI_BASE_URL + '/models';
      const request = async (): Promise<ModelChoice[]> => {
        const choices: ModelChoice[] = [];
        const cursors = new Set<string>();
        const endpoint = new URL(url);
        while (!controller.signal.aborted) {
          const response = await this.fetchRequest(endpoint.href, { headers, signal: controller.signal, redirect: 'error' });
          if (!response.ok) throw new Error();
          const payload: unknown = await response.json();
          choices.push(...modelChoices(payload, provider, key));
          const page = payload as { has_more?: unknown; last_id?: unknown };
          if (provider !== 'claude' || page.has_more !== true) return choices;
          const cursor = page.last_id;
          if (typeof cursor !== 'string' || !cursor || cursors.has(cursor) || (key && cursor.includes(key))) throw new Error();
          cursors.add(cursor);
          endpoint.searchParams.set('after_id', cursor);
        }
        throw new Error();
      };
      const live = await Promise.race([request(), timeout]);
      const merged = new Map((provider === 'claude' ? models : []).map((choice) => [choice.id, choice]));
      for (const choice of live) if (!merged.has(choice.id)) merged.set(choice.id, choice);
      return {
        models: [...merged.values()],
        status: provider === 'claude' ? 'Built-in models and the Anthropic list.' : live.length ? 'Models from the server.' : 'The server listed no matching models.',
      };
    } catch {
      return { models, status: provider === 'local' ? 'No model list answered at that address.' : 'The provider’s model list was unavailable. Showing built-in models.' };
    } finally {
      clearTimeout(timer);
    }
  }
}
