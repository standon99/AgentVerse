import { focusForTyping } from './input-kind.js';

export interface TextEntryRequest {
  /**
   * Where the field belongs: the composer row of the conversation bubble. A wallpaper host, which
   * cannot take keyboard focus, will ignore it and open a small pop-up window instead.
   */
  readonly host: HTMLElement;
  readonly placeholder: string;
  /** Called with trimmed, non-empty text. The field stays open and is cleared for the next message. */
  submit(text: string): void;
  /** The user backed out (Escape). Not called by `close()`. */
  cancel?(): void;
}

/**
 * The game's only way to ask for a line of text. The conversation stays open across messages,
 * so a request lasts until `close()` or the user cancels.
 */
export interface TextEntry {
  open(request: TextEntryRequest): void;
  /**
   * While the villager cannot take a prompt (a turn is running) the field is disabled and shows
   * `hint`; pass undefined to accept text again.
   */
  setBlocked(hint: string | undefined): void;
  focus(): void;
  close(): void;
  readonly isOpen: boolean;
}

const MAX_PROMPT_LENGTH = 4000;

/** An HTML text field placed inside the conversation bubble. Enter submits, Escape cancels. */
export class InlineTextEntry implements TextEntry {
  private readonly form: HTMLFormElement;
  private readonly input: HTMLInputElement;
  private request: TextEntryRequest | undefined;

  constructor() {
    this.form = document.createElement('form');
    this.form.className = 'text-entry';
    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.maxLength = MAX_PROMPT_LENGTH;
    this.input.autocomplete = 'off';
    this.input.spellcheck = true;
    this.input.enterKeyHint = 'send';
    this.input.setAttribute('aria-label', 'Prompt');
    this.form.append(this.input);

    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = this.input.value.trim();
      const request = this.request;
      if (text.length > 0 && request && !this.input.disabled) {
        this.input.value = '';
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
    this.input.value = '';
    this.input.disabled = false;
    this.input.placeholder = request.placeholder;
    request.host.append(this.form);
    focusForTyping(this.input);
  }

  setBlocked(hint: string | undefined): void {
    const request = this.request;
    if (!request) {
      return;
    }
    const wasBlocked = this.input.disabled;
    this.input.disabled = hint !== undefined;
    this.input.placeholder = hint ?? request.placeholder;
    // Back to typing once the villager is free, unless the user has moved focus elsewhere.
    if (wasBlocked && hint === undefined && (document.activeElement === null || document.activeElement === document.body)) {
      focusForTyping(this.input);
    }
  }

  focus(): void {
    if (this.request && !this.input.disabled) {
      focusForTyping(this.input);
    }
  }

  close(): void {
    this.request = undefined;
    this.input.blur();
    this.form.remove();
  }
}
