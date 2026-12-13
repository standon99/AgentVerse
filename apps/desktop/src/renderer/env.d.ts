import type { AppBridge } from '@agentverse/protocol';

declare global {
  interface Window {
    /** Provided by the preload script in Electron; absent in a plain browser. */
    readonly village?: AppBridge;
    /** Words from a host that knows more than the view about where it runs. Absent in Electron and a plain browser. */
    readonly villageHost?: {
      /** What to say by the key fields while this host cannot store keys. */
      readonly noKeyStorage?: string;
    };
  }
}
