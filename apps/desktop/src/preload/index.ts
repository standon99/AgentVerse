import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type AgentEvent,
  type AgentEventListener,
  type AppBridge,
  type AppSnapshot,
  type DirectorView,
  type HostUsageSample,
  type LibraryUpdate,
  type PlaceableCatalogue,
  type WorldUpdate,
} from '@agentverse/protocol';

/**
 * Exposes `window.village`. Only these functions cross into the page; `ipcRenderer` itself is
 * never exposed, so the page cannot send on arbitrary channels.
 */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const bridge: AppBridge = {
  getPerformanceMachine: () => ipcRenderer.invoke(IPC.getPerformanceMachine),
  onPerformanceMachine: (listener) => subscribe(IPC.performanceMachine, listener),
  startUsage: () => ipcRenderer.invoke(IPC.startUsage),
  stopUsage: () => ipcRenderer.invoke(IPC.stopUsage),
  onUsageSample: (listener) => subscribe<HostUsageSample>(IPC.usageSample, listener),

  getSnapshot: () => ipcRenderer.invoke(IPC.getSnapshot),
  sendPrompt: (villagerId, text) => ipcRenderer.invoke(IPC.sendPrompt, villagerId, text),
  resolvePermission: (villagerId, requestId, decision) =>
    ipcRenderer.invoke(IPC.resolvePermission, villagerId, requestId, decision),
  interrupt: (villagerId) => ipcRenderer.invoke(IPC.interrupt, villagerId),
  wake: (villagerId) => ipcRenderer.invoke(IPC.wake, villagerId),
  markResultSeen: (villagerId) => ipcRenderer.invoke(IPC.markResultSeen, villagerId),
  updateVillager: (villagerId, patch) => ipcRenderer.invoke(IPC.updateVillager, villagerId, patch),
  shareContext: (fromId, toId) => ipcRenderer.invoke(IPC.shareContext, fromId, toId),
  discardContext: (villagerId) => ipcRenderer.invoke(IPC.discardContext, villagerId),
  setApiKey: (provider, key) => ipcRenderer.invoke(IPC.setApiKey, provider, key),
  clearApiKey: (provider) => ipcRenderer.invoke(IPC.clearApiKey, provider),
  listModels: (request) => ipcRenderer.invoke(IPC.listModels, request),
  onAgentEvent: (listener: AgentEventListener) => subscribe<AgentEvent>(IPC.agentEvent, listener),
  onSnapshot: (listener: (snapshot: AppSnapshot) => void) => subscribe<AppSnapshot>(IPC.snapshot, listener),

  getWorld: () => ipcRenderer.invoke(IPC.getWorld),
  onWorldUpdate: (listener: (update: WorldUpdate) => void) => subscribe<WorldUpdate>(IPC.worldUpdate, listener),
  submitIntent: (request) => ipcRenderer.invoke(IPC.submitIntent, request),
  cancelTask: (villagerId) => ipcRenderer.invoke(IPC.cancelTask, villagerId),
  pickUpVillager: (villagerId) => ipcRenderer.invoke(IPC.pickUpVillager, villagerId),
  dropVillager: (villagerId, tile) => ipcRenderer.invoke(IPC.dropVillager, villagerId, tile),
  pickUpAnimal: (animalId) => ipcRenderer.invoke(IPC.pickUpAnimal, animalId),
  dropAnimal: (animalId, tile) => ipcRenderer.invoke(IPC.dropAnimal, animalId, tile),
  availableActions: (villagerId, actionIds) => ipcRenderer.invoke(IPC.availableActions, villagerId, actionIds),
  setViewVisible: (visible) => ipcRenderer.invoke(IPC.setViewVisible, visible),
  setTimeOfDay: (choice) => ipcRenderer.invoke(IPC.setTimeOfDay, choice),
  setWeather: (choice) => ipcRenderer.invoke(IPC.setWeather, choice),
  setGameMode: (mode) => ipcRenderer.invoke(IPC.setGameMode, mode),
  getMaps: () => ipcRenderer.invoke(IPC.getMaps),
  mapCommand: (command) => ipcRenderer.invoke(IPC.mapCommand, command),

  getDirector: () => ipcRenderer.invoke(IPC.getDirector),
  directorCommand: (command) => ipcRenderer.invoke(IPC.directorCommand, command),
  onDirectorUpdate: (listener: (view: DirectorView) => void) => subscribe<DirectorView>(IPC.directorUpdate, listener),

  getPlaceables: () => ipcRenderer.invoke(IPC.getPlaceables),
  onPlaceablesChanged: (listener: (catalogue: PlaceableCatalogue) => void) => subscribe<PlaceableCatalogue>(IPC.placeablesChanged, listener),
  previewPlacement: (request) => ipcRenderer.invoke(IPC.previewPlacement, request),
  placeThing: (request) => ipcRenderer.invoke(IPC.placeThing, request),
  placeNatural: (kind, at, variant) => ipcRenderer.invoke(IPC.placeNatural, kind, at, variant),
  cancelPlacement: (id) => ipcRenderer.invoke(IPC.cancelPlacement, id),
  previewMove: (from, to) => ipcRenderer.invoke(IPC.previewMove, from, to),
  moveFeature: (from, to) => ipcRenderer.invoke(IPC.moveFeature, from, to),
  removeFeature: (at) => ipcRenderer.invoke(IPC.removeFeature, at),
  removeAnimal: (animalId) => ipcRenderer.invoke(IPC.removeAnimal, animalId),
  finishNow: (placementId) => ipcRenderer.invoke(IPC.finishNow, placementId),
  undoEdit: () => ipcRenderer.invoke(IPC.undoEdit),
  getUndoState: () => ipcRenderer.invoke(IPC.getUndoState),
  previewGround: (ground, at) => ipcRenderer.invoke(IPC.previewGround, ground, at),
  paintGround: (ground, tiles, continuing) => ipcRenderer.invoke(IPC.paintGround, ground, tiles, continuing),

  addVillager: () => ipcRenderer.invoke(IPC.addVillager),
  removeVillager: (villagerId) => ipcRenderer.invoke(IPC.removeVillager, villagerId),

  listClaudeCodeSessions: () => ipcRenderer.invoke(IPC.listClaudeCodeSessions),
  clearClaudeExport: () => ipcRenderer.invoke(IPC.clearClaudeExport),
  pickClaudeExport: () => ipcRenderer.invoke(IPC.pickClaudeExport),
  importChat: (request) => ipcRenderer.invoke(IPC.importChat, request),

  getLibrary: () => ipcRenderer.invoke(IPC.getLibrary),
  libraryCommand: (command) => ipcRenderer.invoke(IPC.libraryCommand, command),
  onLibraryUpdate: (listener: (update: LibraryUpdate) => void) => subscribe<LibraryUpdate>(IPC.libraryUpdate, listener),
};

contextBridge.exposeInMainWorld('village', bridge);
