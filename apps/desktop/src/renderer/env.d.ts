import type { VillageBridge } from '@agent-village/protocol';

declare global {
  interface Window {
    /** Provided by the preload script in Electron; absent in a plain browser. */
    readonly village?: VillageBridge;
  }
}
