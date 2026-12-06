import type { PermissionRequest } from '@agent-village/protocol';
import type { ScreenPoint } from '../input/pointer-source.js';
import { button, el, truncate } from './dom.js';

export type BubbleContent =
  /** A single line: status while working, or a nudge ("needs you"). Not interactive. */
  | { readonly kind: 'line'; readonly text: string; readonly tone: 'normal' | 'alert' }
  | { readonly kind: 'approval'; readonly request: PermissionRequest; allow(): void; deny(): void }
  | { readonly kind: 'result'; readonly text: string; openChat(): void };

const RESULT_PREVIEW_LENGTH = 280;
const DETAIL_PREVIEW_LENGTH = 600;

/** An HTML speech bubble that follows a villager's head on screen. */
export class SpeechBubble {
  readonly element: HTMLDivElement;
  private shownKey: string | undefined;

  constructor(layer: HTMLElement) {
    this.element = el('div', { className: 'bubble speech-bubble' });
    this.element.hidden = true;
    layer.append(this.element);
  }

  /** True while the pointer is over the bubble, so it is not closed from under the user. */
  get isHovered(): boolean {
    return !this.element.hidden && this.element.matches(':hover');
  }

  get isInteractive(): boolean {
    return !this.element.hidden && !this.element.classList.contains('passive');
  }

  show(content: BubbleContent): void {
    // Rebuilding on every frame would reset hover and focus; only rebuild on change.
    const key = contentKey(content);
    if (key === this.shownKey && !this.element.hidden) {
      return;
    }
    this.shownKey = key;
    this.element.replaceChildren(...render(content));
    this.element.classList.toggle('passive', content.kind === 'line');
    this.element.classList.toggle('alert', content.kind === 'line' && content.tone === 'alert');
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
    this.shownKey = undefined;
  }

  /** @param anchor the point just above the villager's head. */
  moveTo(anchor: ScreenPoint): void {
    this.element.style.left = `${Math.round(anchor.x)}px`;
    this.element.style.top = `${Math.round(anchor.y)}px`;
  }
}

function contentKey(content: BubbleContent): string {
  switch (content.kind) {
    case 'line':
      return `line:${content.tone}:${content.text}`;
    case 'approval':
      return `approval:${content.request.id}`;
    case 'result':
      return `result:${content.text}`;
  }
}

function render(content: BubbleContent): Node[] {
  switch (content.kind) {
    case 'line':
      return [el('div', { className: 'bubble-line', text: content.text })];
    case 'approval': {
      const { request } = content;
      return [
        el('div', { className: 'approval-title', text: 'May I?' }),
        el('div', { className: 'bubble-summary', text: request.summary }),
        request.detail ? el('pre', { className: 'bubble-detail', text: truncate(request.detail, DETAIL_PREVIEW_LENGTH, false) }) : undefined,
        el('div', { className: 'bubble-actions' }, button('Allow', content.allow, 'button primary'), button('Deny', content.deny, 'button danger')),
      ].filter((node): node is HTMLDivElement | HTMLPreElement => node !== undefined);
    }
    case 'result': {
      const link = button('Open chat', content.openChat, 'link');
      return [
        el('div', { className: 'bubble-title', text: 'Done' }),
        el('div', { className: 'bubble-summary', text: truncate(content.text, RESULT_PREVIEW_LENGTH) }),
        el('div', { className: 'bubble-actions' }, link),
      ];
    }
  }
}
