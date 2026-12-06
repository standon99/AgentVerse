import type { ScreenPoint } from './pointer-source.js';

export interface TextEntryRequest {
  /** Where the field should appear: the bottom-centre of the speech bubble it belongs to. */
  readonly anchor: ScreenPoint;
  readonly placeholder: string;
  submit(text: string): void;
  cancel?(): void;
}

/**
 * The game's only way to ask for a line of text. In a window it is an inline field over the
 * bubble; a wallpaper host, which cannot take keyboard focus, will open a small pop-up window.
 */
export interface TextEntry {
  open(request: TextEntryRequest): void;
  /** Follow a moving villager. */
  moveTo(anchor: ScreenPoint): void;
  close(): void;
  readonly isOpen: boolean;
}

const MAX_PROMPT_LENGTH = 4000;

/** An HTML text field positioned over the game surface. Enter submits, Escape cancels. */
export class InlineTextEntry implements TextEntry {
  private readonly form: HTMLFormElement;
  private readonly input: HTMLInputElement;
  private request: TextEntryRequest | undefined;

  constructor(layer: HTMLElement) {
    this.form = document.createElement('form');
    this.form.className = 'text-entry bubble';
    this.form.hidden = true;
    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.maxLength = MAX_PROMPT_LENGTH;
    this.input.autocomplete = 'off';
    this.input.spellcheck = true;
    this.input.setAttribute('aria-label', 'Prompt');
    const hint = document.createElement('div');
    hint.className = 'text-entry-hint';
    hint.textContent = 'Enter to send · Esc to close';
    this.form.append(this.input, hint);
    layer.append(this.form);

    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = this.input.value.trim();
      const request = this.request;
      if (text.length > 0 && request) {
        this.close();
        request.submit(text);
      }
    });
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        const request = this.request;
        this.close();
        request?.cancel?.();
      }
    });
  }

  get isOpen(): boolean {
    return this.request !== undefined;
  }

  open(request: TextEntryRequest): void {
    this.request = request;
    this.input.placeholder = request.placeholder;
    this.input.value = '';
    this.form.hidden = false;
    this.moveTo(request.anchor);
    this.input.focus();
  }

  moveTo(anchor: ScreenPoint): void {
    this.form.style.left = `${Math.round(anchor.x)}px`;
    this.form.style.top = `${Math.round(anchor.y)}px`;
  }

  close(): void {
    this.request = undefined;
    this.form.hidden = true;
    this.input.blur();
  }
}
