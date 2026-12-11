import { formatAdvice } from '../editor/editor-format.js';
import type { StatusTone } from '../editor/editor-controller.js';

/** The little the status update may touch on an element: text, tooltip and class names. */
export interface StatusTarget {
  textContent: string | null;
  title: string;
  readonly classList: { toggle(name: string, force?: boolean): boolean };
}

/** The four elements of the editor's status line. */
export interface StatusParts {
  readonly status: StatusTarget;
  readonly statusText: StatusTarget;
  readonly advice: StatusTarget;
  readonly adviceText: StatusTarget;
}

/** What the status line is told: what the tool will do here, advice about it, and whether it is a refusal. */
export interface StatusContent {
  readonly status: string;
  readonly advice: readonly string[] | undefined;
  readonly tone: StatusTone;
}

/**
 * Shows the status line. It changes only text, tooltips and class names, never the elements
 * themselves, and the line's box has a fixed size in the styles, so nothing beside it moves
 * as the words change. The tooltip carries the full words for when the box has to cut them.
 */
export function renderStatus(parts: StatusParts, content: StatusContent): void {
  const advice = formatAdvice(content.advice);
  parts.statusText.textContent = content.status;
  parts.adviceText.textContent = advice;
  parts.advice.title = content.advice?.join(' ') ?? '';
  parts.advice.classList.toggle('is-empty', advice === '');
  parts.status.title = advice === '' ? content.status : `${content.status} ${content.advice?.join(' ') ?? ''}`;
  parts.status.classList.toggle('refusal', content.tone === 'refusal');
}
