import type { ModelChoice, ModelList, ModelListRequest } from '@agentverse/protocol';
import { button, el } from './dom.js';

/** The model list request shared by the two settings panels. */
export type ListModels = (request: ModelListRequest) => Promise<ModelList>;

const OTHER = 'other';

/** Keeps a saved model selectable even when the server omits it. */
export function modelOptions(models: readonly ModelChoice[], saved: string): readonly ModelChoice[] {
  return saved && !models.some(({ id }) => id === saved) ? [...models, { id: saved, label: saved }] : models;
}

/** Selects a listed model or accepts a custom model name. */
export class ModelPicker {
  readonly element: HTMLDivElement;
  private readonly select = el('select', { attrs: { 'aria-label': 'Model' } });
  private readonly custom = el('input', { attrs: { 'aria-label': 'Custom model name', type: 'text', autocomplete: 'off', spellcheck: 'false' } });
  private readonly status = el('p', { className: 'muted small', attrs: { role: 'status' } });
  private models: readonly ModelChoice[] = [];
  private request: ModelListRequest | undefined;
  private revision = 0;

  constructor(private readonly listModels: ListModels) {
    this.element = el('div', { className: 'field' },
      el('label', { className: 'field' }, el('span', { className: 'field-label', text: 'Model' }), this.select),
      this.custom, el('div', { className: 'settings-actions' }, this.status, button('Refresh', () => void this.load(true))));
    this.select.addEventListener('change', () => {
      this.custom.hidden = this.select.value !== OTHER;
      if (!this.custom.hidden) this.custom.focus();
    });
    this.render('');
  }

  get value(): string {
    return this.select.value === OTHER ? this.custom.value : this.select.value.slice(6);
  }

  configure(request: ModelListRequest, model?: string): void {
    const changed = request.provider !== this.request?.provider || request.baseUrl !== this.request?.baseUrl;
    this.request = request;
    if (changed) this.models = [];
    if (changed || model !== undefined) this.render(model ?? this.value);
    if (changed || model !== undefined) void this.load(false);
  }

  private async load(refresh: boolean): Promise<void> {
    if (!this.request) return;
    const revision = ++this.revision;
    this.status.textContent = 'Looking for models…';
    const result = await this.listModels({ ...this.request, refresh }).catch(() => ({ models: [], status: 'Could not load the model list.' }));
    if (revision !== this.revision) return;
    const value = this.value;
    const custom = this.select.value === OTHER;
    this.models = result.models;
    this.render(value, custom);
    this.status.textContent = result.status;
  }

  private render(value: string, custom = false): void {
    this.select.replaceChildren(
      ...modelOptions(this.models, custom ? '' : value).map(({ id, label }) => el('option', { text: label, attrs: { value: 'model:' + id } })),
      el('option', { text: 'Other…', attrs: { value: OTHER } }),
    );
    this.select.value = custom || !value ? OTHER : 'model:' + value;
    this.custom.value = custom ? value : '';
    this.custom.hidden = this.select.value !== OTHER;
  }
}
