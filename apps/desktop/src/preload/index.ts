import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type AgentEvent,
  type AgentEventListener,
  type AppSnapshot,
  type VillageBridge,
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

const bridge: VillageBridge = {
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
};

contextBridge.exposeInMainWorld('village', bridge);
