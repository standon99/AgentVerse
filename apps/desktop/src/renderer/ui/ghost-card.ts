import type { SubagentView } from '@agent-village/protocol';
import type { ScreenPoint } from '../input/pointer-source.js';
import { el, truncate } from './dom.js';

/** What the card over a hovered ghost says. */
export interface GhostCardContent {
  readonly title: string;
  /** The subagent's type, if it has one, and how long it has been running. */
  readonly meta: string;
  /** Its latest activity, newest last. */
  readonly lines: readonly string[];
}

const MAX_LINES = 5;
const LINE_LENGTH = 72;
const TITLE_LENGTH = 60;

/** "12s", "3m 05s", "1h 02m": how long something has been running, to the second while it is short. */
export function formatRunning(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

export function ghostCardContent(subagent: SubagentView, nowMs: number): GhostCardContent {
  const started = Date.parse(subagent.startedAt);
  const running = `running ${formatRunning(Number.isNaN(started) ? 0 : nowMs - started)}`;
  return {
    title: truncate(subagent.title, TITLE_LENGTH),
    meta: subagent.subagentType ? `${subagent.subagentType} · ${running}` : running,
    lines: subagent.activity.slice(-MAX_LINES).map((line) => truncate(line, LINE_LENGTH)),
  };
}

/**
 * A small card over a hovered ghost: what its subagent was asked, how long it has been at it and
 * what it did last. Styled as a passive speech bubble, so it never takes clicks.
 */
export class GhostCard {
  readonly element: HTMLDivElement;
  private shownKey: string | undefined;

  constructor(layer: HTMLElement) {
    this.element = el('div', { className: 'bubble passive ghost-card' });
    this.element.hidden = true;
    layer.append(this.element);
  }

  /** @param anchor the point just above the ghost's head. */
  show(content: GhostCardContent, anchor: ScreenPoint): void {
    const key = `${content.title}\n${content.meta}\n${content.lines.join('\n')}`;
    if (key !== this.shownKey || this.element.hidden) {
      this.shownKey = key;
      const lines = content.lines.length > 0 ? content.lines : ['Getting started…'];
      this.element.replaceChildren(
        el('div', { className: 'bubble-title', text: content.title }),
        el('div', { className: 'ghost-card-meta', text: content.meta }),
        el('ul', { className: 'ghost-card-lines' }, ...lines.map((line) => el('li', { text: line }))),
      );
      this.element.hidden = false;
    }
    this.element.style.left = `${Math.round(anchor.x)}px`;
    this.element.style.top = `${Math.round(anchor.y)}px`;
  }

  hide(): void {
    this.element.hidden = true;
    this.shownKey = undefined;
  }
}
