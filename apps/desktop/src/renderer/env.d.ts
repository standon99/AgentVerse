import type { AppBridge } from '@agentverse/protocol';

declare global {
  interface Window {
    /** Provided by the preload script in Electron; absent in a plain browser. */
    readonly village?: AppBridge;
  }
}
