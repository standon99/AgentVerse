import { BrowserWindow, dialog, type FileFilter, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron';
import { APP_INDEX_URL, serveAppScheme } from './app-protocol.js';
import type { PushPayload, RendererSink } from './ipc-router.js';

export interface VillageWindowOptions {
  readonly preloadPath: string;
  readonly iconPath: string;
  /** Dev server URL while developing; undefined in a built app. */
  readonly devServerUrl: string | undefined;
  /** The built renderer (index.html, scripts and the art), served over the app scheme. */
  readonly rendererDir: string;
  /** Called when the window becomes visible or not (shown, hidden, minimised, restored, closed). */
  readonly onVisibilityChange: (visible: boolean) => void;
  /** Called after the window has closed, so helpers such as usage sampling can stop. */
  readonly onClosed?: () => void;
}

/**
 * The one game window. Locks the renderer down: isolated, sandboxed, no Node, no navigation
 * away from the app, no new windows, no permission grants. The CSP itself is in index.html.
 */
export class VillageWindow implements RendererSink {
  private window: BrowserWindow | undefined;
  private schemeServed = false;

  constructor(private readonly options: VillageWindowOptions) {}

  open(): void {
    if (this.window && !this.window.isDestroyed()) {
      if (this.window.isMinimized()) {
        this.window.restore();
      }
      this.window.focus();
      return;
    }
    const window = new BrowserWindow({
      width: 1100,
      height: 720,
      minWidth: 640,
      minHeight: 420,
      title: 'AgentVerse',
      icon: this.options.iconPath,
      show: false,
      backgroundColor: '#2f5d2a',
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
    // The core slows the world and pauses the director while nobody can see the village.
    const visibility = this.options.onVisibilityChange;
    window.on('show', () => visibility(true));
    window.on('restore', () => visibility(true));
    window.on('hide', () => visibility(false));
    window.on('minimize', () => visibility(false));

    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // The app is a single page; any navigation is either a bug or something injected.
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    contents.session.setPermissionCheckHandler(() => false);
    // View warnings and errors also go to the terminal, where problems in a built app are visible.
    contents.on('console-message', (details) => {
      if (details.level === 'warning' || details.level === 'error') {
        console.warn(`[view ${details.level}] ${details.message} (${details.sourceId}:${details.lineNumber})`);
      }
    });
    contents.on('render-process-gone', (_event, details) => console.error(`[view] renderer stopped: ${details.reason}`));

    if (this.options.devServerUrl) {
      void window.loadURL(this.options.devServerUrl);
    } else {
      if (!this.schemeServed) {
        serveAppScheme(this.options.rendererDir);
        this.schemeServed = true;
      }
      void window.loadURL(APP_INDEX_URL);
    }
    window.on('closed', () => {
      this.window = undefined;
      visibility(false);
      this.options.onClosed?.();
    });
  }

  /** Asks the user for one existing file with the system's dialog, over the village window. Undefined when cancelled. */
  async chooseFile(title: string, filters: FileFilter[]): Promise<string | undefined> {
    const window = this.window;
    const options: OpenDialogOptions = { title, properties: ['openFile'], filters };
    const result = window && !window.isDestroyed() ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    return result.canceled ? undefined : result.filePaths[0];
  }

  /** Asks the owner where to save a portable file. */
  async chooseSaveFile(title: string, defaultPath: string, filters: FileFilter[]): Promise<string | undefined> {
    const window = this.window;
    const options = { title, defaultPath, filters };
    const result = window && !window.isDestroyed() ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    return result.canceled ? undefined : result.filePath;
  }

  /** Shows a one-time message about a recovered save. */
  async showNotice(message: string): Promise<void> {
    const window = this.window;
    const options = { type: 'info' as const, message };
    if (window && !window.isDestroyed()) await dialog.showMessageBox(window, options);
    else await dialog.showMessageBox(options);
  }

  send(channel: string, payload: PushPayload): void {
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
