import { claudeModelIds, DEFAULT_OPENAI_MODEL, type CredentialStatus, type DirectorBrain } from '@agentverse/protocol';
import { el } from './dom.js';
import { ModelPicker, type ListModels } from './model-picker.js';

/** Common local servers and their usual addresses (as in the director package's LOCAL_PRESETS). */
const LOCAL_SERVERS: readonly { readonly label: string; readonly baseUrl: string }[] = [
  { label: 'Ollama', baseUrl: 'http://localhost:11434/v1' },
  { label: 'llama.cpp server', baseUrl: 'http://localhost:8080/v1' },
  { label: 'LM Studio', baseUrl: 'http://localhost:1234/v1' },
];
const DEFAULT_CLOUD_MODEL = claudeModelIds.haiku;
const DEFAULT_LOCAL_MODEL = 'qwen3.5:4b';

/** Edits the orchestrator's brain and its model. */
export class DirectorBrainForm {
  readonly element: HTMLDivElement;
  private readonly brainKind: HTMLSelectElement;
  private readonly cloudModel: ModelPicker;
  private readonly cloudFields: HTMLDivElement;
  private readonly keyHint: HTMLParagraphElement;
  private readonly localServer: HTMLSelectElement;
  private readonly localUrl: HTMLInputElement;
  private readonly localModel: ModelPicker;
  private readonly localFields: HTMLDivElement;

  constructor(listModels: ListModels, private readonly getCredentials: () => CredentialStatus) {
    this.brainKind = el(
      'select',
      { attrs: { 'aria-label': 'Brain' } },
      el('option', { text: 'Scripted planner (free, offline)', attrs: { value: 'scripted' } }),
      el('option', { text: 'Claude (uses your API key)', attrs: { value: 'cloud' } }),
      el('option', { text: 'GPT (uses your OpenAI API key)', attrs: { value: 'openai' } }),
      el('option', { text: 'Local model (OpenAI-compatible server)', attrs: { value: 'local' } }),
    );
    this.cloudModel = new ModelPicker(listModels);
    this.keyHint = el('p', { className: 'muted small' });
    this.cloudFields = el('div', {}, this.cloudModel.element, this.keyHint);
    this.localServer = el(
      'select',
      { attrs: { 'aria-label': 'Server' } },
      ...LOCAL_SERVERS.map((s) => el('option', { text: s.label, attrs: { value: s.baseUrl } })),
      el('option', { text: 'Other address', attrs: { value: '' } }),
    );
    this.localUrl = el('input', { attrs: { type: 'url', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Base URL' } });
    this.localModel = new ModelPicker(listModels);
    this.localFields = el('div', {}, field('Server', this.localServer), field('Base URL', this.localUrl), this.localModel.element);
    this.localServer.addEventListener('change', () => {
      if (this.localServer.value) this.localUrl.value = this.localServer.value;
      this.loadLocalModels();
    });
    this.localUrl.addEventListener('change', () => this.loadLocalModels());
    this.brainKind.addEventListener('change', () => this.showBrainFields());
    this.element = el('div', {}, field('Plan with', this.brainKind), this.cloudFields, this.localFields);
  }

  read(): DirectorBrain {
    const kind = this.brainKind.value;
    let brain: DirectorBrain;
    if (kind === 'cloud') {
      brain = { kind: 'cloud', model: this.cloudModel.value.trim() || DEFAULT_CLOUD_MODEL };
    } else if (kind === 'openai') {
      brain = { kind, model: this.cloudModel.value.trim() || DEFAULT_OPENAI_MODEL };
    } else if (kind === 'local') {
      brain = { kind: 'local', baseUrl: this.localUrl.value.trim(), model: this.localModel.value.trim() };
    } else {
      brain = { kind: 'scripted' };
    }
    return brain;
  }

  fill(brain: DirectorBrain): void {
    this.brainKind.value = brain.kind;
    const url = brain.kind === 'local' ? brain.baseUrl : (LOCAL_SERVERS[0]?.baseUrl ?? '');
    this.localUrl.value = url;
    this.localServer.value = LOCAL_SERVERS.some((s) => s.baseUrl === url) ? url : '';
    this.showBrainFields(brain.kind === 'scripted' ? undefined : brain.model);
  }

  private loadLocalModels(model?: string): void {
    this.localModel.configure({ provider: 'local', baseUrl: this.localUrl.value.trim() }, model ?? (this.localModel.value || DEFAULT_LOCAL_MODEL));
  }

  private showBrainFields(model?: string): void {
    const kind = this.brainKind.value;
    this.cloudFields.hidden = kind !== 'cloud' && kind !== 'openai';
    if (kind === 'cloud' || kind === 'openai') this.cloudModel.configure({ provider: kind === 'cloud' ? 'claude' : 'openai' }, model ?? (kind === 'cloud' ? DEFAULT_CLOUD_MODEL : DEFAULT_OPENAI_MODEL));
    if (kind === 'local') this.loadLocalModels(model);
    this.localFields.hidden = this.brainKind.value !== 'local';
    this.updateKeyHint();
  }

  updateKeyHint(): void {
    const credentials = this.getCredentials();
    const hasKey = this.brainKind.value === 'openai' ? credentials.openai : credentials.anthropic;
    this.keyHint.textContent = hasKey
      ? 'Uses the API key stored in Town hall Settings. Calls are billed to the key’s owner; the usage below shows tokens and any known cost.'
      : 'No API key is stored. Add one in Town hall Settings first, or plans will fail.';
    this.keyHint.className = hasKey ? 'muted small' : 'notice';
  }
}

function field(label: string, control: HTMLElement): HTMLLabelElement {
  return el('label', { className: 'field' }, el('span', { className: 'field-label', text: label }), control);
}
