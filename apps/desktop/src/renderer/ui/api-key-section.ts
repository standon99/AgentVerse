import type { KeyProvider } from '@agentverse/protocol';
import type { VillageState } from '../game/village-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import { button, el } from './dom.js';
import type { TownHallSection } from './town-hall-section.js';

/** The shared API key controls for Town hall Settings. */
export function apiKeySection(state: VillageState, commands: CommandRegistry<VillageCommands>): TownHallSection {
  const blocks = (['anthropic', 'openai'] as const).map((provider: KeyProvider) => {
    const name = provider === 'anthropic' ? 'Anthropic' : 'OpenAI';
    const service = provider === 'anthropic' ? 'Claude' : 'OpenAI';
    const status = el('p', { attrs: { role: 'status' } });
    const input = el('input', { attrs: { type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': name + ' API key' } });
    const submit = (): void => {
      const key = input.value.trim();
      input.value = '';
      if (key && !input.disabled) commands.execute('credentials.save', { provider, key });
    };
    const save = button('Save key', submit, 'button primary');
    const remove = button('Remove key', () => {
      input.value = '';
      commands.execute('credentials.clear', { provider });
    }, 'button danger');
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') submit();
    });
    const update = (): void => {
      const credentials = state.current.credentials;
      const stored = credentials[provider];
      status.textContent = !credentials.encryptionAvailable
        ? 'Secure storage is not available on this computer, so a key cannot be saved. (On Linux, install and unlock a keyring such as GNOME Keyring or KWallet.)'
        : stored ? 'A key is stored.' : 'No key is stored.';
      status.className = !credentials.encryptionAvailable ? 'key-status notice' : stored ? 'key-status ok' : 'key-status';
      input.disabled = !credentials.encryptionAvailable;
      save.disabled = input.disabled;
      if (input.disabled) input.value = '';
      remove.disabled = input.disabled || !stored;
    };
    state.subscribe(update);
    update();
    return el('div', { className: 'api-key-block' }, el('h4', { text: name + ' API key' }),
      el('p', { className: 'muted small', text: 'The key is stored encrypted on this computer, using your operating system’s secure storage. It is never shown again, never sent to this window, and only used to talk to ' + service + '.' }),
      el('p', { className: 'muted small', text: service + ' usage is billed by ' + name + ' to the owner of the key. A sleeping villager costs nothing.' }),
      status, input, el('div', { className: 'settings-actions' }, remove, save));
  });
  return { id: 'api-keys', title: 'API keys', element: el('div', {}, ...blocks) };
}
