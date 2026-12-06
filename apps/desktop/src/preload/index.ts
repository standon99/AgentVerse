import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type AgentEvent,
  type AgentEventListener,
  type AppBridge,
  type AppSnapshot,
  type DirectorView,
  type WorldUpdate,
} from '@agent-village/protocol';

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
  getSnapshot: () => ipcRenderer.invoke(IPC.getSnapshot),
  sendPrompt: (villagerId, text) => ipcRenderer.invoke(IPC.sendPrompt, villagerId, text),
  resolvePermission: (villagerId, requestId, decision) =>
    ipcRenderer.invoke(IPC.resolvePermission, villagerId, requestId, decision),
  interrupt: (villagerId) => ipcRenderer.invoke(IPC.interrupt, villagerId),
  wake: (villagerId) => ipcRenderer.invoke(IPC.wake, villagerId),
  markResultSeen: (villagerId) => ipcRenderer.invoke(IPC.markResultSeen, villagerId),
  updateVillager: (villagerId, patch) => ipcRenderer.invoke(IPC.updateVillager, villagerId, patch),
  setApiKey: (key) => ipcRenderer.invoke(IPC.setApiKey, key),
  clearApiKey: () => ipcRenderer.invoke(IPC.clearApiKey),
  onAgentEvent: (listener: AgentEventListener) => subscribe<AgentEvent>(IPC.agentEvent, listener),
  onSnapshot: (listener: (snapshot: AppSnapshot) => void) => subscribe<AppSnapshot>(IPC.snapshot, listener),

  getWorld: () => ipcRenderer.invoke(IPC.getWorld),
  onWorldUpdate: (listener: (update: WorldUpdate) => void) => subscribe<WorldUpdate>(IPC.worldUpdate, listener),
  submitIntent: (request) => ipcRenderer.invoke(IPC.submitIntent, request),
  cancelTask: (villagerId) => ipcRenderer.invoke(IPC.cancelTask, villagerId),
  pickUpVillager: (villagerId) => ipcRenderer.invoke(IPC.pickUpVillager, villagerId),
  dropVillager: (villagerId, tile) => ipcRenderer.invoke(IPC.dropVillager, villagerId, tile),
  setViewVisible: (visible) => ipcRenderer.invoke(IPC.setViewVisible, visible),

  getDirector: () => ipcRenderer.invoke(IPC.getDirector),
  directorCommand: (command) => ipcRenderer.invoke(IPC.directorCommand, command),
  onDirectorUpdate: (listener: (view: DirectorView) => void) => subscribe<DirectorView>(IPC.directorUpdate, listener),
};

contextBridge.exposeInMainWorld('village', bridge);
