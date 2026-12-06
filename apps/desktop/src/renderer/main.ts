import type { VillageBridge } from '@agent-village/protocol';
import { VillageApp } from './app/village-app.js';
import { SimulatedBridge, parseScenario } from './bridge/simulated-bridge.js';
import { VillageState } from './game/village-state.js';
import { CommandRegistry } from './input/command-registry.js';
import type { VillageCommands } from './input/commands.js';
import { DomPointerSource } from './input/pointer-source.js';
import { DomKeySource, StandaloneBindings } from './input/standalone-bindings.js';
import { InlineTextEntry } from './input/text-entry.js';
import { BrowserFrameScheduler, DocumentVisibility, RenderLoop } from './loop/render-loop.js';
import { villagerPortrait } from './scene/portraits.js';
import { VillageScene } from './scene/village-scene.js';
import { ChatPanel } from './ui/chat-panel.js';
import { ContextMenu } from './ui/context-menu.js';
import { ConversationBubble } from './ui/conversation-bubble.js';
import { NoticeBanner } from './ui/notice-banner.js';
import { SettingsPanel } from './ui/settings-panel.js';
import { WakePopup } from './ui/wake-popup.js';

/**
 * Composition root of the view: picks the bridge, builds every piece, and binds standalone
 * window input to commands. A wallpaper host would differ only in the bindings, the pointer
 * source and the text entry.
 */
async function main(): Promise<void> {
  const stage = requireElement('stage');
  const overlay = requireElement('overlay');
  const panels = requireElement('panels');

  // In Electron the preload provides the real bridge; in a plain browser, simulate one.
  const simulated = window.village === undefined;
  const scenario = parseScenario(window.location.search);
  if (simulated && scenario === 'ui-gallery') {
    // A review page of every UI component, without the village. Loaded on demand so the
    // village itself never carries it.
    const { showGallery } = await import('./gallery/ui-gallery.js');
    await showGallery(document.body);
    return;
  }
  const bridge: VillageBridge = window.village ?? new SimulatedBridge(scenario);

  const state = new VillageState(bridge);
  await state.connect();

  const commands = new CommandRegistry<VillageCommands>((command, error) => console.error(`Command ${command} failed`, error));
  const scene = await VillageScene.create(stage);
  const pointer = new DomPointerSource(stage);

  const app = new VillageApp({
    bridge,
    state,
    scene,
    commands,
    pointer,
    bubbleLayer: overlay,
    conversation: new ConversationBubble(overlay, state, commands, new InlineTextEntry()),
    menu: new ContextMenu(overlay),
    wakePopup: new WakePopup(panels, villagerPortrait),
    chat: new ChatPanel(panels, state, commands),
    settings: new SettingsPanel(panels, state, commands),
    now: () => Date.now(),
    random: Math.random,
  });
  new NoticeBanner(overlay, state, commands, simulated ? 'Browser preview: simulated agent' : undefined);

  const bindings = new StandaloneBindings(pointer, new DomKeySource(document), app, commands, () => performance.now());
  bindings.attach();

  const loop = new RenderLoop(
    {
      frame: (deltaMs) => {
        bindings.refreshHover();
        app.frame(deltaMs);
      },
      isActive: () => app.isActive(),
    },
    new BrowserFrameScheduler(),
    new DocumentVisibility(document),
  );
  // Respond to input on the next display frame rather than after an ambient wait.
  pointer.subscribe({ move: () => loop.nudge(), down: () => loop.nudge(), zoom: () => loop.nudge() });
  loop.start();
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing #${id} in index.html`);
  }
  return element;
}

main().catch((error: unknown) => {
  console.error('The village view failed to start', error);
  document.body.textContent = 'The village could not start. See the developer console for details.';
});
