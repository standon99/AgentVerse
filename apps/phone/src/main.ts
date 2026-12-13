import { Capacitor } from '@capacitor/core';
import { previewMapFiles } from '../../desktop/src/renderer/bridge/preview-map-files.js';
import packageInfo from '../package.json' with { type: 'json' };
import { DeviceVillage } from './device-village.js';
import { keepTypingInView } from './keyboard.js';
import { nativeTextFiles } from './storage/native-files.js';
import { MemoryTextFiles } from './storage/text-files.js';

/** Opens the village saved on this device, hands it to the desktop app's view, and starts the view. */
async function main(): Promise<void> {
  const files = Capacitor.isNativePlatform() ? nativeTextFiles() : new MemoryTextFiles();
  const village = await DeviceVillage.open({ files, appVersion: packageInfo.version, mapFiles: previewMapFiles });
  Object.defineProperty(window, 'village', { value: village });
  Object.defineProperty(window, 'villageHost', {
    value: { noKeyStorage: 'Keys cannot be saved in the iPhone and iPad app yet. The villagers here are simulated.' },
  });
  keepTypingInView(window);
  await import('../../desktop/src/renderer/main.js');
}

main().catch((error: unknown) => {
  console.error('The village could not be opened', error);
  document.body.textContent = 'The village could not be opened. Close the app and open it again.';
});
