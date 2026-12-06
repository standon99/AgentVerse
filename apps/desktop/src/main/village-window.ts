import { BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import type { AgentEvent, AppSnapshot } from '@agent-village/protocol';
import type { RendererSink } from './ipc-router.js';

export interface VillageWindowOptions {
  readonly preloadPath: string;
  /** Dev server URL while developing; undefined in a built app. */
  readonly devServerUrl: string | undefined;
  readonly indexHtmlPath: string;
}

/**
 * The one game window. Locks the renderer down: isolated, sandboxed, no Node, no navigation
 * away from the app, no new windows, no permission grants. The CSP itself is in index.html.
 */
export class VillageWindow implements RendererSink {
  private window: BrowserWindow | undefined;

  constructor(private readonly options: VillageWindowOptions) {}

  open(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.focus();
      return;
    }
    const window = new BrowserWindow({
      width: 1100,
      height: 720,
      minWidth: 640,
      minHeight: 420,
      title: 'Agent Village',
      show: false,
      backgroundColor: '#3f7f3a',
      autoHideMenuBar: true,
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        spellcheck: false,
      },
    });
    this.window = window;

    window.once('ready-to-show', () => window.show());
    // The page title would otherwise replace the window title.
    window.on('page-title-updated', (event) => event.preventDefault());

    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // The app is a single page; any navigation is either a bug or something injected.
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    contents.session.setPermissionCheckHandler(() => false);

    if (this.options.devServerUrl) {
      void window.loadURL(this.options.devServerUrl);
    } else {
      void window.loadFile(this.options.indexHtmlPath);
    }
    window.on('closed', () => {
      this.window = undefined;
    });
  }

  send(channel: string, payload: AgentEvent | AppSnapshot): void {
    const window = this.window;
    if (window && !window.isDestroyed()) {
      window.webContents.send(channel, payload);
    }
  }

  isTrusted(event: IpcMainInvokeEvent): boolean {
    const window = this.window;
    if (!window || window.isDestroyed()) {
      return false;
    }
    // Compare frame identity by tokens rather than object identity, which Electron does not promise.
    const frame = event.senderFrame;
    const main = window.webContents.mainFrame;
    return (
      event.sender.id === window.webContents.id &&
      frame !== null &&
      frame.processId === main.processId &&
      frame.frameToken === main.frameToken
    );
  }
}
