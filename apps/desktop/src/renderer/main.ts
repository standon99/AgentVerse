import { apiKeySection } from './ui/api-key-section.js';
import type { AppBridge, PerformanceMachine } from '@agentverse/protocol';
import { VillageApp } from './app/village-app.js';
import { AssetLoader } from './art/asset-loader.js';
import { AnimalArt } from './art/animal-art.js';
import { VillageArt } from './art/village-art.js';
import { EditorController } from './editor/editor-controller.js';
import { chooseLevel, PERFORMANCE_LEVELS } from './game/performance.js';
import { performancePreference, soundPreference } from './game/preferences.js';
import { DirectorState } from './game/director-state.js';
import { VillageState } from './game/village-state.js';
import { WorldState } from './game/world-state.js';
import { CommandRegistry } from './input/command-registry.js';
import type { VillageCommands } from './input/commands.js';
import { usingTouch, watchInputKind } from './input/input-kind.js';
import { DomPointerSource } from './input/pointer-source.js';
import { DomKeySource, StandaloneBindings } from './input/standalone-bindings.js';
import { InlineTextEntry } from './input/text-entry.js';
import { BrowserFrameScheduler, DocumentVisibility, RenderLoop } from './loop/render-loop.js';
import { drawMarkers } from './scene/markers.js';
import { HEAD_PORTRAIT, portraitPainter } from './scene/portraits.js';
import { VillageScene } from './scene/village-scene.js';
import { ChatPanel } from './ui/chat-panel.js';
import { ContextMenu } from './ui/context-menu.js';
import { ConversationBubble } from './ui/conversation-bubble.js';
import { DirectorPanel } from './ui/director-panel.js';
import { EditorButton } from './ui/editor-button.js';
import { EditorPanel } from './ui/editor-panel.js';
import { InlineConfirm } from './ui/inline-confirm.js';
import { createMapsSection } from './ui/maps-section.js';
import { PaletteArt } from './ui/palette-art.js';
import { PerformanceButton } from './ui/performance-button.js';
import { NoticeBanner } from './ui/notice-banner.js';
import { SettingsPanel } from './ui/settings-panel.js';
import { ShareBubble } from './ui/share-bubble.js';
import { el } from './ui/dom.js';
import { SkyIndicator } from './ui/sky-indicator.js';
import { VillageAudio } from './audio/engine.js';
import { SoundButton } from './ui/sound-button.js';
import { ModeButton } from './ui/mode-button.js';
import { ResourceBar } from './ui/resource-bar.js';
import { Toasts } from './ui/toast.js';
import { TownHallButton } from './ui/town-hall-button.js';
import { TownRegister } from './ui/town-register.js';
import { WakePopup } from './ui/wake-popup.js';
import { LibraryState } from './game/library-state.js';
import { LibraryPanel } from './ui/library-panel.js';

/**
 * Composition root of the view: picks the bridge, loads the art, builds every piece, and binds
 * standalone window input to commands. A wallpaper host would differ only in the bindings, the
 * pointer source and the text entry.
 */
async function main(): Promise<void> {
  const root = requireElement('village-root');
  const stage = requireElement('stage');
  const overlay = requireElement('overlay');
  const panels = requireElement('panels');

  watchInputKind(document);

  const search = window.location.search;
  let bridge: AppBridge;
  let previewLabel: string | undefined;
  let startAt: import('@agentverse/protocol').TilePoint | undefined;
  if (window.village) {
    bridge = window.village;
  } else {
    // A plain browser: the whole core runs in the page. Loaded only here, so the desktop app's
    // view does not carry the simulation and director.
    const { SimulatedBridge, parseDemoKinds, parseScenario, parseSeed } = await import('./bridge/simulated-bridge.js');
    const { parseSky } = await import('./bridge/preview-sky.js');
    startAt = (await import('./bridge/preview-view.js')).parseStartView(search);
    const scenario = parseScenario(search);
    if (scenario === 'ui-gallery') {
      // A review page of every UI component, without the village.
      const { showGallery } = await import('./gallery/ui-gallery.js');
      await showGallery(document.body);
      return;
    }
    const simulated = new SimulatedBridge(scenario, parseSeed(search), parseDemoKinds(search), parseSky(search));
    bridge = simulated;
    previewLabel = `Browser preview: simulated agent · seed ${simulated.seed}`;
  }

  const rootStyle = getComputedStyle(document.documentElement);
  const loader = new AssetLoader(document.baseURI);
  const state = new VillageState(bridge);
  const world = new WorldState(() => performance.now());
  const director = new DirectorState(bridge);
  const library = new LibraryState(bridge);
  const [art] = await Promise.all([VillageArt.load(loader, drawMarkers(rootStyle)), state.connect(), world.connect(bridge), director.connect(), library.connect()]);

  // Toasts sit on the root so an open side panel cannot cover them.
  const toasts = new Toasts(root);
  const commands = new CommandRegistry<VillageCommands>((command, error) => {
    console.error(`Command ${command} failed`, error);
    const detail = error instanceof Error ? error.message : String(error);
    toasts.show(detail || `Something went wrong (${command}).`, 'refusal');
  });
  const editor = new EditorController({ bridge, world, notify: (text, tone) => toasts.show(text, tone), touch: () => usingTouch() });
  await editor.connect();
  const scene = await VillageScene.create(stage, art, world);
  const pointer = new DomPointerSource(stage);
  // The view controls sit together in the top-left corner.
  const corner = el('div', { className: 'corner-buttons' });
  overlay.append(corner);
  new TownHallButton(corner, commands);
  const editorButton = new EditorButton(corner, commands);
  const preference = performancePreference(window.localStorage);
  const menu = new ContextMenu(overlay);
  let choice = preference.load();
  let machine: PerformanceMachine = {};
  let level = chooseLevel(choice, machine);
  const performanceButton = new PerformanceButton(corner, menu, (selected) => {
    preference.save(selected);
    choice = selected;
    applyPerformance();
  }, choice, machine, {
    start: () => void bridge.startUsage().catch((error: unknown) => console.error('Could not start usage sampling', error)),
    stop: () => void bridge.stopUsage().catch((error: unknown) => console.error('Could not stop usage sampling', error)),
    onSample: (listener) => bridge.onUsageSample(listener),
  });
  const sounds = soundPreference(window.localStorage);
  let soundOn = sounds.load();
  const audio = new VillageAudio({ performanceLevel: () => level, muted: !soundOn });
  const soundButton = new SoundButton(corner);
  const toggleSound = (): void => {
    if (!audio.available) return;
    soundOn = !soundOn;
    sounds.save(soundOn);
    audio.setMuted(!soundOn);
    soundButton.set(soundOn, true);
  };
  soundButton.onToggle(toggleSound);
  soundButton.set(soundOn && audio.available, audio.available);
  audio.onUnavailable = () => soundButton.set(false, false);
  commands.register('audio.toggle', { run: toggleSound, isEnabled: () => audio.available });
  // The sky button shows the weather and time of day and opens their controls.
  const skyIndicator = new SkyIndicator(corner, {
    menu,
    layer: overlay,
    choose: (weatherChoice) =>
      void bridge
        .setWeather(weatherChoice)
        .then((reply) => {
          if (!reply.ok) toasts.show(reply.reason, 'refusal');
        })
        .catch((error: unknown) => console.error('Could not set the weather', error)),
    chooseTimeOfDay: (choice) => commands.execute('world.setTimeOfDay', { choice }),
  });
  const showSky = (): void => skyIndicator.set(world.weather, world.dayPhase, world.weatherHeld, world.timeOfDayHeld);
  showSky();
  world.subscribe({ sky: showSky });
  // The game mode, chosen here, and the village's wood and stone beside it.
  const modeButton = new ModeButton(corner, menu, (mode) =>
    void bridge
      .setGameMode(mode)
      .then((reply) => toasts.show(reply.ok ? reply.summary : reply.reason, reply.ok ? 'info' : 'refusal'))
      .catch((error: unknown) => console.error('Could not switch the game mode', error)),
  );
  const resourceBar = new ResourceBar(corner);
  const showGame = (): void => {
    modeButton.set(world.gameMode);
    resourceBar.set(world.gameMode, world.resources);
    skyIndicator.setMode(world.gameMode);
  };
  showGame();
  world.subscribe({ game: showGame });

  const confirm = new InlineConfirm(overlay);
  const register = new TownRegister({
    village: state,
    commands,
    menu,
    confirm,
    looks: art.theme.presets.map((id) => ({ id, name: art.manifest.presets[id]?.name ?? id })),
    portrait: portraitPainter(art.looks, HEAD_PORTRAIT),
    importer: bridge,
    notify: (text, tone) => toasts.show(text, tone),
  });

  const listModels = bridge.listModels.bind(bridge);
  const townHallSections = [apiKeySection(state, commands, window.villageHost?.noKeyStorage), createMapsSection(bridge, confirm)];
  const directorPanel = new DirectorPanel(panels, director, state, commands, register, townHallSections, listModels);
  const app = new VillageApp({
    bridge,
    state,
    world,
    director,
    scene,
    looks: art.looks,
    animalArt: new AnimalArt(art.manifest, art.theme, art.sprites),
    animations: art.manifest.characters.animations,
    actions: art.manifest.characters.actions,
    commands,
    pointer,
    bubbleLayer: overlay,
    corner,
    portrait: portraitPainter(art.looks, HEAD_PORTRAIT),
    conversation: new ConversationBubble(overlay, state, commands, new InlineTextEntry()),
    menu,
    wakePopup: new WakePopup(panels, portraitPainter(art.looks)),
    chat: new ChatPanel(panels, state, commands, library),
    settings: new SettingsPanel(panels, state, commands, listModels),
    directorPanel,
    library,
    libraryPanel: new LibraryPanel(panels, library, commands, confirm),
    editor,
    editorPanel: new EditorPanel(panels, editor, new PaletteArt(art), commands),
    editorButton,
    confirm,
    share: new ShareBubble(overlay),
    toasts,
    now: () => Date.now(),
    localNow: () => performance.now(),
    performanceLevel: () => level,
    sound: audio,
    reducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    ...(startAt ? { startAt } : {}),
  });
  new NoticeBanner(overlay, state, commands, previewLabel);

  const bindings = new StandaloneBindings(pointer, new DomKeySource(document), app, commands, () => performance.now());
  bindings.attach();

  const visibility = new DocumentVisibility(document);
  const unlockSound = (): void => audio.unlock();
  document.addEventListener('pointerdown', unlockSound);
  document.addEventListener('keydown', unlockSound);
  visibility.onChange(() => audio.setHidden(visibility.isHidden()));
  audio.setHidden(visibility.isHidden());
  const loop = new RenderLoop(
    {
      frame: (deltaMs, timeMs) => {
        bindings.refreshHover();
        app.frame(deltaMs);
        performanceButton.noteFrame(timeMs);
      },
      isActive: () => app.isActive(),
    },
    new BrowserFrameScheduler(),
    visibility,
  );
  function applyPerformance(): void {
    level = chooseLevel(choice, machine);
    const { activeFps, ambientFps } = PERFORMANCE_LEVELS[level];
    loop.setRates(activeFps, ambientFps);
    performanceButton.set(choice, machine);
  }

  let receivedMachineUpdate = false;
  bridge.onPerformanceMachine((report) => {
    receivedMachineUpdate = true;
    machine = report;
    applyPerformance();
  });
  try {
    const report = await bridge.getPerformanceMachine();
    if (!receivedMachineUpdate) machine = report;
  } catch (error) {
    console.warn('Could not read performance inputs', error);
  }
  applyPerformance();
  // The core slows the world and pauses the director while nobody can see the village.
  // A failure here only happens while the app is quitting: the page is hidden as the window
  // closes, after the core has stopped listening. There is nobody left to tell, so ignore it.
  const reportVisibility = (): void => void bridge.setViewVisible(!visibility.isHidden()).catch(() => undefined);
  visibility.onChange(reportVisibility);
  reportVisibility();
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
