import type { DirectorBrain, DirectorCommand, DirectorView } from '@agentverse/protocol';
import type { DirectorState } from '../game/director-state.js';
import type { VillageState } from '../game/village-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import {
  CADENCE_CHOICES,
  cadenceFromOption,
  cadenceOptionValue,
  describeBrain,
  describeDirectorState,
  describeProgress,
  formatCost,
  formatTokens,
  nearestCadence,
  ORCHESTRATOR_OFF_TEXT,
} from './director-format.js';
import { button, el, formatClock } from './dom.js';
import { SidePanel } from './side-panel.js';
import type { TownRegister } from './town-register.js';

/** Common local servers and their usual addresses (as in the director package's LOCAL_PRESETS). */
const LOCAL_SERVERS: readonly { readonly label: string; readonly baseUrl: string }[] = [
  { label: 'Ollama', baseUrl: 'http://localhost:11434/v1' },
  { label: 'llama.cpp server', baseUrl: 'http://localhost:8080/v1' },
  { label: 'LM Studio', baseUrl: 'http://localhost:1234/v1' },
];
const DEFAULT_CLOUD_MODEL = 'claude-haiku-5-5';
const DEFAULT_LOCAL_MODEL = 'qwen3.5:4b';

const OUTCOME_MARK: Record<'accepted' | 'rejected' | 'repeat', string> = { accepted: '✓', rejected: '✗', repeat: '↺' };

/**
 * The town hall: the register of who lives in the village, then the orchestrator's controls.
 * Give it instructions, see what stands and what it last planned, set the theme, the pace of regular looks
 * and which brain it uses, play or pause it, and watch what it costs. Everything goes through commands; the director itself lives in the core.
 */
export class DirectorPanel {
  private readonly panel: SidePanel;
  private readonly playButton: HTMLButtonElement;
  private readonly cadence: HTMLSelectElement;
  private readonly offNote: HTMLParagraphElement;
  private readonly instruction: HTMLTextAreaElement;
  private readonly instructions: HTMLUListElement;
  private readonly message: HTMLParagraphElement;
  private readonly plan: HTMLDivElement;
  private readonly theme: HTMLInputElement;
  private readonly brainKind: HTMLSelectElement;
  private readonly cloudModel: HTMLInputElement;
  private readonly cloudFields: HTMLDivElement;
  private readonly keyHint: HTMLParagraphElement;
  private readonly localServer: HTMLSelectElement;
  private readonly localUrl: HTMLInputElement;
  private readonly localModel: HTMLInputElement;
  private readonly localFields: HTMLDivElement;
  private readonly brainNow: HTMLParagraphElement;
  private readonly usage: HTMLDListElement;
  private readonly prices: HTMLParagraphElement;
  private ticker: ReturnType<typeof setInterval> | undefined;

  constructor(
    layer: HTMLElement,
    private readonly director: DirectorState,
    private readonly village: VillageState,
    private readonly commands: CommandRegistry<VillageCommands>,
    /** Everyone who lives in the village, shown above the orchestrator. */
    private readonly register: TownRegister,
  ) {
    this.panel = new SidePanel(layer, 'director-panel');
    this.panel.setTitle('Town hall');

    this.playButton = button('Play', () => this.send(this.director.current?.playing ? { type: 'pause' } : { type: 'play' }), 'button primary');
    this.cadence = el('select', { attrs: { 'aria-label': 'How often to look for work when no plan is in progress' } }, ...CADENCE_CHOICES.map((c) => el('option', { text: c.label, attrs: { value: cadenceOptionValue(c.ms) } })));
    this.cadence.addEventListener('change', () => {
      const cadenceMs = cadenceFromOption(this.cadence.value);
      if (cadenceMs !== undefined) this.send({ type: 'set-cadence', cadenceMs });
    });
    this.offNote = el('p', { className: 'muted small', text: ORCHESTRATOR_OFF_TEXT });
    this.offNote.hidden = true;

    this.instruction = el('textarea', { className: 'director-prompt', attrs: { rows: '2', placeholder: 'For example: dam the stream, then replant the forest', 'aria-label': 'Instruction' } });
    this.instruction.maxLength = 300;
    this.instruction.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        this.instruct();
      }
    });
    this.instructions = el('ul', { className: 'director-list' });
    this.message = el('p', { className: 'director-message' });
    this.plan = el('div', { className: 'director-plan' });

    this.theme = el('input', { attrs: { type: 'text', maxlength: '300', autocomplete: 'off', placeholder: 'For example: a quiet medieval village', 'aria-label': 'Theme' } });
    this.theme.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.send({ type: 'set-theme', text: this.theme.value });
    });

    this.brainKind = el(
      'select',
      { attrs: { 'aria-label': 'Brain' } },
      el('option', { text: 'Scripted planner (free, offline)', attrs: { value: 'scripted' } }),
      el('option', { text: 'Claude (uses your API key)', attrs: { value: 'cloud' } }),
      el('option', { text: 'Local model (OpenAI-compatible server)', attrs: { value: 'local' } }),
    );
    this.cloudModel = el('input', { attrs: { type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Claude model' } });
    this.keyHint = el('p', { className: 'muted small' });
    this.cloudFields = el('div', {}, field('Model', this.cloudModel), this.keyHint);
    this.localServer = el(
      'select',
      { attrs: { 'aria-label': 'Server' } },
      ...LOCAL_SERVERS.map((s) => el('option', { text: s.label, attrs: { value: s.baseUrl } })),
      el('option', { text: 'Other address', attrs: { value: '' } }),
    );
    this.localUrl = el('input', { attrs: { type: 'url', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Base URL' } });
    this.localModel = el('input', { attrs: { type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Local model name' } });
    this.localFields = el('div', {}, field('Server', this.localServer), field('Base URL', this.localUrl), field('Model name', this.localModel));
    this.localServer.addEventListener('change', () => {
      if (this.localServer.value) this.localUrl.value = this.localServer.value;
    });
    this.brainKind.addEventListener('change', () => this.showBrainFields());
    this.brainNow = el('p', { className: 'muted small' });
    this.usage = el('dl', { className: 'director-usage' });
    this.prices = el('p', { className: 'muted small' });

    this.panel.body.append(
      register.element,
      el('section', { className: 'settings-section' }, el('div', { className: 'director-controls' }, this.playButton, this.cadence), this.offNote, this.message),
      el(
        'section',
        { className: 'settings-section' },
        el('h3', { text: 'Give an instruction' }),
        this.instruction,
        el('div', { className: 'settings-actions' }, el('span', { className: 'muted small', text: 'Enter to give · it stays until done or removed' }), button('Give', () => this.instruct(), 'button primary')),
        el('p', { className: 'label', text: 'Standing instructions' }),
        this.instructions,
      ),
      el('section', { className: 'settings-section' }, el('h3', { text: 'Latest plan' }), this.plan),
      el(
        'section',
        { className: 'settings-section' },
        el('h3', { text: 'Theme' }),
        el('p', { className: 'muted small', text: 'One overarching prompt that steers what it builds and tends.' }),
        this.theme,
        el('div', { className: 'settings-actions' }, button('Save theme', () => this.send({ type: 'set-theme', text: this.theme.value }), 'button')),
      ),
      el(
        'section',
        { className: 'settings-section' },
        el('h3', { text: 'Brain' }),
        this.brainNow,
        field('Plan with', this.brainKind),
        this.cloudFields,
        this.localFields,
        el('div', { className: 'settings-actions' }, button('Use this brain', () => this.applyBrain(), 'button primary')),
      ),
      el('section', { className: 'settings-section' }, el('h3', { text: 'Usage' }), this.usage, this.prices),
    );

    this.panel.onClose(() => {
      this.stopTicker();
      register.close();
    });
    director.subscribe(() => this.render());
    village.subscribe(() => {
      this.updateKeyHint();
      if (this.panel.isOpen) register.render();
    });
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  coveredWidth(viewportWidth: number): number {
    return this.panel.coveredWidth(viewportWidth);
  }

  open(): void {
    this.panel.open();
    this.fillForms();
    this.register.render();
    this.render();
    this.instruction.focus();
    this.stopTicker();
    // The countdown to the next look moves on its own.
    this.ticker = setInterval(() => this.renderStatus(), 1000);
  }

  close(): void {
    this.panel.close();
  }

  private stopTicker(): void {
    if (this.ticker !== undefined) clearInterval(this.ticker);
    this.ticker = undefined;
  }

  private send(command: DirectorCommand): void {
    this.commands.execute('director.command', { command });
  }

  private instruct(): void {
    const text = this.instruction.value.trim();
    if (text.length === 0) return;
    this.send({ type: 'instruct', text });
    this.instruction.value = '';
  }

  private applyBrain(): void {
    const kind = this.brainKind.value;
    let brain: DirectorBrain;
    if (kind === 'cloud') {
      brain = { kind: 'cloud', model: this.cloudModel.value.trim() || DEFAULT_CLOUD_MODEL };
    } else if (kind === 'local') {
      brain = { kind: 'local', baseUrl: this.localUrl.value.trim(), model: this.localModel.value.trim() };
    } else {
      brain = { kind: 'scripted' };
    }
    this.send({ type: 'set-brain', brain });
  }

  /** Puts the saved choices in the form fields. Only on opening, so typing is never overwritten. */
  private fillForms(): void {
    const view = this.director.current;
    if (!view) return;
    this.theme.value = view.theme;
    const brain = view.brain;
    this.brainKind.value = brain.kind;
    this.cloudModel.value = brain.kind === 'cloud' ? brain.model : DEFAULT_CLOUD_MODEL;
    const url = brain.kind === 'local' ? brain.baseUrl : (LOCAL_SERVERS[0]?.baseUrl ?? '');
    this.localUrl.value = url;
    this.localServer.value = LOCAL_SERVERS.some((s) => s.baseUrl === url) ? url : '';
    this.localModel.value = brain.kind === 'local' ? brain.model : DEFAULT_LOCAL_MODEL;
    this.showBrainFields();
  }

  private showBrainFields(): void {
    this.cloudFields.hidden = this.brainKind.value !== 'cloud';
    this.localFields.hidden = this.brainKind.value !== 'local';
    this.updateKeyHint();
  }

  private updateKeyHint(): void {
    const hasKey = this.village.current.credentials.hasApiKey;
    this.keyHint.textContent = hasKey
      ? 'Uses the API key stored in villager settings. Calls are billed to the key’s owner; the usage below estimates the cost.'
      : 'No API key is stored. Add one in any villager’s settings first, or plans will fail.';
    this.keyHint.className = hasKey ? 'muted small' : 'notice';
  }

  private render(): void {
    const view = this.director.current;
    if (!view || !this.panel.isOpen) return;
    this.renderStatus();
    const off = view.cadenceMs === null;
    this.playButton.disabled = off;
    this.playButton.textContent = off ? 'Off' : view.playing ? 'Pause' : 'Play';
    this.playButton.className = off || view.playing ? 'button' : 'button primary';
    if (document.activeElement !== this.cadence) this.cadence.value = cadenceOptionValue(nearestCadence(view.cadenceMs));
    this.brainNow.textContent = `Now: ${describeBrain(view.brain)}`;

    const tone = view.lastMessage?.tone;
    this.message.hidden = off || !view.lastMessage;
    this.message.className = tone === 'error' ? 'notice director-message' : 'muted small director-message';
    this.message.textContent = view.lastMessage ? `${formatClock(new Date(view.lastMessage.at).toISOString())}: ${view.lastMessage.text}` : '';

    this.instructions.replaceChildren(
      ...(view.instructions.length === 0
        ? [el('li', { className: 'muted small', text: 'None. Villagers follow their own routines.' })]
        : view.instructions.map((instruction) => {
            const progress = describeProgress(instruction.progress);
            const remove = button('×', () => this.send({ type: 'remove-instruction', id: instruction.id }), 'pixel-close');
            remove.setAttribute('aria-label', `Remove "${instruction.text}"`);
            remove.title = 'Remove';
            return el(
              'li',
              { className: 'director-item' },
              el('div', {}, el('div', { text: instruction.text }), progress ? el('div', { className: 'muted small', text: `Done so far: ${progress}` }) : undefined),
              remove,
            );
          })),
    );

    this.renderPlan(view);
    this.renderUsage(view);
  }

  private renderStatus(): void {
    const view = this.director.current;
    if (!view) return;
    const off = view.cadenceMs === null;
    this.offNote.hidden = !off;
    // The muted line under the controls is the off explanation, so the header does not repeat it.
    this.panel.setSubtitle(off ? '' : describeDirectorState(view, Date.now()), view.state === 'limited' ? 'alert' : 'normal');
  }

  private renderPlan(view: DirectorView): void {
    const plan = view.lastPlan;
    if (!plan) {
      this.plan.replaceChildren(el('p', { className: 'muted small', text: 'No plan yet. Press Play, then give it an instruction.' }));
      return;
    }
    this.plan.replaceChildren(
      el('p', { className: 'muted small', text: formatClock(new Date(plan.at).toISOString()) }),
      el('p', { text: plan.note || 'No note.' }),
      el(
        'ul',
        { className: 'director-list' },
        ...(plan.outcomes.length === 0
          ? [el('li', { className: 'muted small', text: 'No villager tasks in this plan.' })]
          : plan.outcomes.map((outcome) =>
              el(
                'li',
                { className: `director-outcome ${outcome.status}` },
                el('span', { className: 'director-mark', text: OUTCOME_MARK[outcome.status] }),
                el('div', {}, el('div', { className: 'mono', text: outcome.intent }), el('div', { className: 'muted small', text: outcome.message })),
              ),
            )),
      ),
    );
  }

  private renderUsage(view: DirectorView): void {
    const u = view.usage;
    const rows: readonly (readonly [string, string])[] = [
      ['Calls', formatTokens(u.calls)],
      ['Tokens in', formatTokens(u.inputTokens)],
      ['Tokens out', formatTokens(u.outputTokens)],
      ['Cached reads / writes', `${formatTokens(u.cacheReadTokens)} / ${formatTokens(u.cacheWriteTokens)}`],
      ['Estimated cost', formatCost(u.estimatedCostUsd)],
      ['Tokens today', formatTokens(u.tokensToday)],
    ];
    this.usage.replaceChildren(...rows.flatMap(([term, value]) => [el('dt', { text: term }), el('dd', { text: value })]));
    this.prices.textContent = `Prices checked ${u.pricesChecked}. Scripted and local planning cost nothing.`;
  }
}

function field(label: string, control: HTMLElement): HTMLLabelElement {
  return el('label', { className: 'field' }, el('span', { className: 'field-label', text: label }), control);
}
