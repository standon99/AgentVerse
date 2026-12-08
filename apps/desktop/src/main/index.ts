import { app } from 'electron';
import { windowIconPath } from './app-path.js';
import { registerAppScheme } from './app-protocol.js';
import { composeVillageApp, type VillageApp } from './composition.js';
import { resolveDataFolder } from './data-folder.js';

/**
 * Process lifecycle only. Object creation lives in composition.ts.
 */

// A readable data folder name in both dev and packaged builds, instead of the npm package name.
// AGENTVERSE_DATA_DIR moves all app data elsewhere: a portable install on a USB stick, or a
// throwaway folder for testing. Must be set before `ready`.
const dataDirOverride = process.env['AGENTVERSE_DATA_DIR'];
app.setPath(
  'userData',
  resolveDataFolder({
    appDataDir: app.getPath('appData'),
    override: dataDirOverride,
    log: (message) => console.error(message),
  }),
);

// The built page is served from its own scheme, which has to be declared before `ready`.
registerAppScheme();

if (!app.requestSingleInstanceLock()) {
  // A second copy would fight the first over the same journals and agent sessions.
  app.quit();
} else {
  let village: VillageApp | undefined;
  let shuttingDown = false;

  app.on('second-instance', () => village?.window.open());

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  app
    .whenReady()
    .then(async () => {
      const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
      if (!app.isPackaged) {
        app.dock?.setIcon(windowIconPath(import.meta.dirname, devServerUrl));
      }
      village = await composeVillageApp({
        userDataDir: app.getPath('userData'),
        mainDir: import.meta.dirname,
        devServerUrl,
        platform: process.platform,
        packaged: app.isPackaged,
      });
      // macOS keeps apps alive without windows; clicking the dock icon reopens it.
      app.on('activate', () => village?.window.open());
    })
    .catch((error: unknown) => {
      console.error('AgentVerse failed to start', error);
      app.exit(1);
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (shuttingDown || !village) {
      return;
    }
    // Hold the quit until agent processes have been stopped, then quit for real.
    event.preventDefault();
    shuttingDown = true;
    village
      .shutdown()
      .catch((error: unknown) => console.error('Error while shutting down', error))
      .finally(() => app.quit());
  });
}
