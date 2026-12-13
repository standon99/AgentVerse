import { Capacitor } from '@capacitor/core';
import { previewMapFiles } from '../../desktop/src/renderer/bridge/preview-map-files.js';
import packageInfo from '../package.json' with { type: 'json' };
import { DeviceVillage } from './device-village.js';
import { nativeTextFiles } from './storage/native-files.js';
import { MemoryTextFiles } from './storage/text-files.js';

/** Opens the village saved on this device, hands it to the desktop app's view, and starts the view. */
async function main(): Promise<void> {
  const files = Capacitor.isNativePlatform() ? nativeTextFiles() : new MemoryTextFiles();
  const village = await DeviceVillage.open({ files, appVersion: packageInfo.version, mapFiles: previewMapFiles });
  Object.defineProperty(window, 'village', { value: village });
  await import('../../desktop/src/renderer/main.js');
}

main().catch((error: unknown) => {
  console.error('The village could not be opened', error);
  document.body.textContent = 'The village could not be opened. Close the app and open it again.';
});
