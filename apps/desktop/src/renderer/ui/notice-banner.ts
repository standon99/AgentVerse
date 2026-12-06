import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { VillageState } from '../game/village-state.js';
import { button, el } from './dom.js';

/**
 * A strip across the top of the village for things the user must not miss: a Claude villager
 * with no API key. In the browser preview it also says that the agent is simulated.
 */
export class NoticeBanner {
  private readonly element: HTMLDivElement;
  private readonly message: HTMLSpanElement;
  private readonly action: HTMLButtonElement;
  private targetVillager: string | undefined;

  constructor(
    layer: HTMLElement,
    private readonly state: VillageState,
    commands: CommandRegistry<VillageCommands>,
    previewLabel: string | undefined,
  ) {
    this.message = el('span');
    this.action = button(
      'Open settings',
      () => {
        if (this.targetVillager) {
          commands.execute('villager.openSettings', { villagerId: this.targetVillager });
        }
      },
      'button small',
    );
    this.element = el('div', { className: 'notice-banner', attrs: { role: 'status' } }, this.message, this.action);
    this.element.hidden = true;
    layer.append(this.element);
    if (previewLabel) {
      layer.append(el('div', { className: 'preview-tag', text: previewLabel }));
    }
    state.subscribe(() => this.update());
    this.update();
  }

  private update(): void {
    const { villagers, credentials } = this.state.current;
    const needsKey = credentials.hasApiKey ? undefined : villagers.find((v) => v.profile.providerId === 'claude');
    this.targetVillager = needsKey?.profile.id;
    this.element.hidden = !needsKey;
    if (needsKey) {
      this.message.textContent = `${needsKey.profile.name} uses Claude, but no API key is stored, so it cannot work yet.`;
    }
  }
}
