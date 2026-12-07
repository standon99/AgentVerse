import type { VillagerProfile } from '@agentverse/protocol';
import { el } from './dom.js';
import { librarySwitchState } from './library-model.js';

/**
 * The "Share library facts" switch in a villager's chat, with one line under it saying what it
 * means. Off by default; a change takes effect from the villager's next turn.
 */
export class LibrarySwitch {
  readonly element: HTMLDivElement;
  private readonly input: HTMLInputElement;
  private readonly note: HTMLParagraphElement;

  constructor(onChange: (shares: boolean) => void) {
    this.input = el('input', { attrs: { type: 'checkbox', role: 'switch' } });
    this.input.addEventListener('change', () => onChange(this.input.checked));
    this.note = el('p', { className: 'muted small library-switch-note' });
    this.element = el(
      'div',
      { className: 'library-switch' },
      el('label', { className: 'library-switch-label' }, this.input, el('span', { className: 'library-switch-track', attrs: { 'aria-hidden': 'true' } }), el('span', { text: 'Share library facts' })),
      this.note,
    );
  }

  update(profile: Pick<VillagerProfile, 'sharesLibrary' | 'providerId'>, libraryStands: boolean): void {
    const state = librarySwitchState(profile.sharesLibrary, libraryStands, profile.providerId);
    this.input.checked = state.checked;
    this.input.disabled = state.disabled;
    this.note.textContent = state.note;
    this.element.classList.toggle('disabled', state.disabled);
  }
}
