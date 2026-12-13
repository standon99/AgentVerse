import { DEFAULT_CLAUDE_MODEL, DEFAULT_OPENAI_MODEL, type ProviderId, type TrustLevel, type VillagerId } from '@agentverse/protocol';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import { focusForTyping } from '../input/input-kind.js';
import type { VillageState } from '../game/village-state.js';
import { button, el } from './dom.js';
import { ModelPicker, type ListModels } from './model-picker.js';
import { SidePanel } from './side-panel.js';

const PROVIDERS: readonly { value: ProviderId; label: string }[] = [
  { value: 'simulated', label: 'Simulated (free, nothing real happens)' },
  { value: 'claude', label: 'Claude (needs an API key)' },
  { value: 'openai', label: 'GPT (OpenAI, needs an API key)' },
  { value: 'local', label: 'Local model' },
];

const LOCAL_PRESETS = [
  { value: 'ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1' },
  { value: 'llamaCpp', label: 'llama.cpp server', baseUrl: 'http://localhost:8080/v1' },
  { value: 'lmStudio', label: 'LM Studio', baseUrl: 'http://localhost:1234/v1' },
  { value: 'other', label: 'Other address', baseUrl: '' },
] as const;

/** Other address leaves the editable address as entered. */
export function localPresetAddress(preset: string, currentAddress: string): string {
  return LOCAL_PRESETS.find((option) => option.value === preset)?.baseUrl || currentAddress;
}

const TRUST_LEVELS: readonly { value: TrustLevel; label: string }[] = [
  { value: 'ask-always', label: 'Ask before every change' },
  { value: 'ask-risky', label: 'Ask before risky actions' },
  { value: 'free-rein', label: 'Free rein inside its workspace' },
];

/** Villager name, provider, model and trust. */
export class SettingsPanel {
  private readonly panel: SidePanel;
  private readonly name: HTMLInputElement;
  private readonly provider: HTMLSelectElement;
  private readonly model: ModelPicker;
  private readonly localFields: HTMLDivElement;
  private readonly localPreset: HTMLSelectElement;
  private readonly localAddress: HTMLInputElement;
  private readonly trust: HTMLSelectElement;
  private readonly saved: HTMLSpanElement;
  private readonly providerWarning: HTMLParagraphElement;
  private readonly openKeys: HTMLButtonElement;
  private readonly gptHint: HTMLParagraphElement;
  private villagerId: VillagerId | undefined;

  constructor(
    layer: HTMLElement,
    private readonly state: VillageState,
    private readonly commands: CommandRegistry<VillageCommands>,
    listModels: ListModels,
  ) {
    this.panel = new SidePanel(layer, 'settings-panel');
    this.name = el('input', { attrs: { type: 'text', maxlength: '40', autocomplete: 'off' } });
    this.provider = select(PROVIDERS);
    this.model = new ModelPicker(listModels);
    this.localPreset = select(LOCAL_PRESETS);
    this.localAddress = el('input', { attrs: { type: 'url', autocomplete: 'off', spellcheck: 'false' } });
    this.localFields = el('div', {},
      field('Server', this.localPreset),
      field('Base URL', this.localAddress),
      el('p', { className: 'muted small', text: 'A local model can talk, but in this version it cannot read or change files or run commands.' }),
    );
    this.trust = select(TRUST_LEVELS);
    this.saved = el('span', { className: 'muted small' });
    this.providerWarning = el('p', { className: 'notice' });

    this.openKeys = button('Open Town hall Settings', () => commands.execute('townHall.settings', {}));
    this.gptHint = el('p', { className: 'muted small', text: 'GPT can talk and remembers its last 20 exchanges. It cannot read or change files or run commands.' });

    this.panel.body.append(
      el(
        'section',
        { className: 'settings-section' },
        el('h3', { text: 'Villager' }),
        field('Name', this.name),
        field('Provider', this.provider),
        this.providerWarning,
        this.openKeys,
        this.gptHint,
        this.localFields,
        this.model.element,
        field('Trust', this.trust, 'What it may do without asking. Anything outside its own workspace folder always asks first.'),
        el('div', { className: 'settings-actions' }, this.saved, button('Save', () => this.saveVillager(), 'button primary')),
      ),
    );

    this.provider.addEventListener('change', () => {
      this.updateWarnings();
      this.configureModel(this.defaultModel());
    });
    this.localPreset.addEventListener('change', () => {
      this.localAddress.value = localPresetAddress(this.localPreset.value, this.localAddress.value);
      this.configureModel();
    });
    this.localAddress.addEventListener('input', () => this.matchLocalPreset());
    this.localAddress.addEventListener('change', () => this.configureModel());
    state.subscribe(() => this.updateWarnings());
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  /** Pixels at the right of the window hidden by this panel; see SidePanel.coveredWidth. */
  coveredWidth(viewportWidth: number): number {
    return this.panel.coveredWidth(viewportWidth);
  }

  /** Pixels at the bottom of the window hidden by this panel as a sheet; see SidePanel.coveredHeight. */
  coveredHeight(viewport: { readonly width: number; readonly height: number }): number {
    return this.panel.coveredHeight(viewport);
  }

  open(villagerId: VillagerId): void {
    const view = this.state.villager(villagerId);
    if (!view) {
      return;
    }
    this.villagerId = villagerId;
    this.panel.setTitle(`${view.profile.name}: settings`);
    this.name.value = view.profile.name;
    this.provider.value = view.profile.providerId;
    this.localAddress.value = view.profile.local?.baseUrl ?? localPresetAddress('ollama', '');
    this.matchLocalPreset();
    this.trust.value = view.profile.trust;
    this.saved.textContent = '';
    this.panel.open();
    this.updateWarnings();
    this.configureModel(view.profile.model);
    focusForTyping(this.name);
  }

  close(): void {
    this.panel.close();
  }

  private saveVillager(): void {
    const id = this.villagerId;
    if (!id) {
      return;
    }
    const local = this.provider.value === 'local';
    this.commands.execute('villager.update', {
      villagerId: id,
      patch: {
        name: this.name.value,
        providerId: this.provider.value as ProviderId,
        model: this.provider.value === 'simulated' ? this.state.villager(id)?.profile.model ?? DEFAULT_CLAUDE_MODEL : this.model.value,
        ...(local ? { local: { baseUrl: this.localAddress.value } } : {}),
        trust: this.trust.value as TrustLevel,
      },
    });
    this.saved.textContent = 'Saved.';
  }

  private defaultModel(): string {
    if (this.provider.value === 'openai') return DEFAULT_OPENAI_MODEL;
    if (this.provider.value === 'local') return 'qwen3.5:4b';
    return DEFAULT_CLAUDE_MODEL;
  }

  private configureModel(model?: string): void {
    const provider = this.provider.value;
    if (provider === 'local') this.model.configure({ provider, baseUrl: this.localAddress.value.trim() }, model);
    if (provider === 'claude' || provider === 'openai') this.model.configure({ provider }, model);
  }

  private updateWarnings(): void {
    const { credentials } = this.state.current;
    const gpt = this.provider.value === 'openai';
    const needsKey = gpt ? !credentials.openai : this.provider.value === 'claude' && !(credentials.anthropic);
    const profile = this.villagerId === undefined ? undefined : this.state.villager(this.villagerId)?.profile;
    const switching = profile !== undefined && this.provider.value !== profile.providerId;
    const local = this.provider.value === 'local';
    this.localFields.hidden = !local;
    this.model.element.hidden = this.provider.value === 'simulated';
    this.gptHint.hidden = !gpt;
    this.openKeys.hidden = !needsKey;
    this.providerWarning.hidden = !needsKey && !switching;
    this.providerWarning.textContent = [
      switching ? 'Switching provider starts a new session.' : '',
      needsKey ? (gpt ? 'GPT needs an OpenAI API key, and none is stored.' : 'Claude needs an Anthropic API key, and none is stored.') : '',
    ].filter(Boolean).join(' ');
  }

  private matchLocalPreset(): void {
    this.localPreset.value = LOCAL_PRESETS.find((preset) => preset.baseUrl === this.localAddress.value.trim())?.value ?? 'other';
  }
}

function select<T extends string>(options: readonly { value: T; label: string }[]): HTMLSelectElement {
  return el('select', {}, ...options.map((option) => el('option', { text: option.label, attrs: { value: option.value } })));
}

function field(label: string, control: HTMLElement, hint?: string): HTMLLabelElement {
  return el('label', { className: 'field' }, el('span', { className: 'field-label', text: label }), control, hint ? el('span', { className: 'muted small', text: hint }) : undefined);
}
