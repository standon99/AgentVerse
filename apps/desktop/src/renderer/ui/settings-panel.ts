import type { ProviderId, TrustLevel, VillagerId } from '@agent-village/protocol';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { VillageState } from '../game/village-state.js';
import { button, el } from './dom.js';
import { SidePanel } from './side-panel.js';

const PROVIDERS: readonly { value: ProviderId; label: string }[] = [
  { value: 'simulated', label: 'Simulated (free, nothing real happens)' },
  { value: 'claude', label: 'Claude (needs an API key)' },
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

/** Villager name, provider, model and trust; and the API key, which is write-only from here. */
export class SettingsPanel {
  private readonly panel: SidePanel;
  private readonly name: HTMLInputElement;
  private readonly provider: HTMLSelectElement;
  private readonly model: HTMLInputElement;
  private readonly modelField: HTMLLabelElement;
  private readonly localFields: HTMLDivElement;
  private readonly localPreset: HTMLSelectElement;
  private readonly localAddress: HTMLInputElement;
  private readonly localModel: HTMLInputElement;
  private readonly trust: HTMLSelectElement;
  private readonly saved: HTMLSpanElement;
  private readonly providerWarning: HTMLParagraphElement;
  private readonly keyStatus: HTMLParagraphElement;
  private readonly keyInput: HTMLInputElement;
  private readonly keySave: HTMLButtonElement;
  private readonly keyRemove: HTMLButtonElement;
  private villagerId: VillagerId | undefined;

  constructor(
    layer: HTMLElement,
    private readonly state: VillageState,
    private readonly commands: CommandRegistry<VillageCommands>,
  ) {
    this.panel = new SidePanel(layer, 'settings-panel');
    this.name = el('input', { attrs: { type: 'text', maxlength: '40', autocomplete: 'off' } });
    this.provider = select(PROVIDERS);
    this.model = el('input', { attrs: { type: 'text', autocomplete: 'off', spellcheck: 'false' } });
    this.modelField = field('Model', this.model, 'Used by the Claude provider only.');
    this.localPreset = select(LOCAL_PRESETS);
    this.localAddress = el('input', { attrs: { type: 'url', autocomplete: 'off', spellcheck: 'false' } });
    this.localModel = el('input', { attrs: { type: 'text', autocomplete: 'off', spellcheck: 'false' } });
    this.localFields = el('div', {},
      field('Server', this.localPreset),
      field('Base URL', this.localAddress),
      field('Model name', this.localModel),
      el('p', { className: 'muted small', text: 'A local model can talk, but in this version it cannot read or change files or run commands.' }),
    );
    this.trust = select(TRUST_LEVELS);
    this.saved = el('span', { className: 'muted small' });
    this.providerWarning = el('p', { className: 'notice' });

    this.keyStatus = el('p', { className: 'key-status' });
    this.keyInput = el('input', {
      attrs: { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'sk-ant-…', 'aria-label': 'Anthropic API key' },
    });
    this.keySave = button('Save key', () => this.saveKey(), 'button primary');
    this.keyRemove = button('Remove key', () => this.commands.execute('credentials.clear', {}), 'button danger');

    this.panel.body.append(
      el(
        'section',
        { className: 'settings-section' },
        el('h3', { text: 'Villager' }),
        field('Name', this.name),
        field('Provider', this.provider),
        this.providerWarning,
        this.modelField,
        this.localFields,
        field('Trust', this.trust, 'What it may do without asking. Anything outside its own workspace folder always asks first.'),
        el('div', { className: 'settings-actions' }, this.saved, button('Save', () => this.saveVillager(), 'button primary')),
      ),
      el(
        'section',
        { className: 'settings-section' },
        el('h3', { text: 'Anthropic API key' }),
        el('p', {
          className: 'muted small',
          text: 'The key is stored encrypted on this computer, using your operating system’s secure storage. It is never shown again, never sent to this window, and only used to talk to Claude.',
        }),
        el('p', {
          className: 'muted small',
          text: 'Claude usage is billed by Anthropic to the owner of the key. A sleeping villager costs nothing.',
        }),
        this.keyStatus,
        this.keyInput,
        el('div', { className: 'settings-actions' }, this.keyRemove, this.keySave),
      ),
    );

    this.provider.addEventListener('change', () => this.updateWarnings());
    this.localPreset.addEventListener('change', () => {
      this.localAddress.value = localPresetAddress(this.localPreset.value, this.localAddress.value);
    });
    this.localAddress.addEventListener('input', () => this.matchLocalPreset());
    this.keyInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        this.saveKey();
      }
    });
    this.panel.onClose(() => {
      // Never leave a typed key sitting in a hidden field.
      this.keyInput.value = '';
    });
    state.subscribe(() => this.updateWarnings());
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  /** Pixels at the right of the window hidden by this panel; see SidePanel.coveredWidth. */
  coveredWidth(viewportWidth: number): number {
    return this.panel.coveredWidth(viewportWidth);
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
    this.model.value = view.profile.model;
    this.localAddress.value = view.profile.local?.baseUrl ?? localPresetAddress('ollama', '');
    this.localModel.value = view.profile.providerId === 'local' ? view.profile.model : 'qwen3.5:4b';
    this.matchLocalPreset();
    this.trust.value = view.profile.trust;
    this.saved.textContent = '';
    this.panel.open();
    this.updateWarnings();
    this.name.focus();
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
        model: local ? this.localModel.value : this.model.value,
        ...(local ? { local: { baseUrl: this.localAddress.value } } : {}),
        trust: this.trust.value as TrustLevel,
      },
    });
    this.saved.textContent = 'Saved.';
  }

  private saveKey(): void {
    const key = this.keyInput.value.trim();
    if (key.length === 0) {
      return;
    }
    this.keyInput.value = '';
    this.commands.execute('credentials.save', { key });
  }

  private updateWarnings(): void {
    const { credentials } = this.state.current;
    if (!credentials.encryptionAvailable) {
      this.keyStatus.textContent =
        'Secure storage is not available on this computer, so a key cannot be saved. (On Linux, install and unlock a keyring such as GNOME Keyring or KWallet.)';
      this.keyStatus.className = 'key-status notice';
    } else if (credentials.hasApiKey) {
      this.keyStatus.textContent = 'A key is stored.';
      this.keyStatus.className = 'key-status ok';
    } else {
      this.keyStatus.textContent = 'No key is stored.';
      this.keyStatus.className = 'key-status';
    }
    this.keyInput.disabled = !credentials.encryptionAvailable;
    this.keySave.disabled = !credentials.encryptionAvailable;
    this.keyRemove.disabled = !credentials.hasApiKey;

    const needsKey = this.provider.value === 'claude' && !credentials.hasApiKey;
    const profile = this.villagerId === undefined ? undefined : this.state.villager(this.villagerId)?.profile;
    const switching = profile !== undefined && this.provider.value !== profile.providerId;
    const local = this.provider.value === 'local';
    this.localFields.hidden = !local;
    this.modelField.hidden = local;
    this.providerWarning.hidden = !needsKey && !switching;
    this.providerWarning.textContent = [
      switching ? 'Switching provider starts a new session.' : '',
      needsKey ? 'Claude needs an API key, and none is stored. Prompts will fail until you add one below.' : '',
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
