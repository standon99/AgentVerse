import type { MatchRange } from './search-model.js';

type Child = Node | string | undefined | false;

interface ElementOptions {
  readonly className?: string;
  readonly text?: string;
  readonly attrs?: Readonly<Record<string, string>>;
}

/**
 * Creates an element. Text is always set with `textContent`, never parsed as HTML, because much
 * of what the UI shows (prompts, agent replies, file paths) is untrusted.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElementOptions = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (options.className) {
    element.className = options.className;
  }
  if (options.text !== undefined) {
    element.textContent = options.text;
  }
  for (const [name, value] of Object.entries(options.attrs ?? {})) {
    element.setAttribute(name, value);
  }
  for (const child of children) {
    if (child) {
      element.append(child);
    }
  }
  return element;
}

export function markMatch(element: HTMLElement, text: string, range?: MatchRange): HTMLElement {
  if (range) {
    element.replaceChildren(text.slice(0, range.start), el('mark', { className: 'search-match', text: text.slice(range.start, range.end) }), text.slice(range.end));
  } else {
    element.textContent = text;
  }
  return element;
}

export function button(label: string, onClick: () => void, className = 'button'): HTMLButtonElement {
  const element = el('button', { className, text: label, attrs: { type: 'button' } });
  element.addEventListener('click', onClick);
  return element;
}

/** @param collapse squash all whitespace to single spaces; off for text shown preformatted. */
export function truncate(text: string, max: number, collapse = true): string {
  const shown = collapse ? text.replace(/\s+/g, ' ').trim() : text.trim();
  return shown.length > max ? `${shown.slice(0, max - 1)}…` : shown;
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** A short timestamp for a chat message: the time alone today, otherwise the date as well. */
export function formatClock(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const today = date.toDateString() === now.toDateString();
  return today
    ? date.toLocaleTimeString(undefined, { timeStyle: 'short' })
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
