import { safeStorage } from 'electron';
import type { Encryptor } from './secret-store.js';

/**
 * Electron `safeStorage`, using the asynchronous API (the synchronous one is deprecated in
 * Electron 45). Must only be used after the app's `ready` event.
 */
export class ElectronSafeStorageEncryptor implements Encryptor {
  constructor(private readonly platform: NodeJS.Platform) {}

  async isAvailable(): Promise<boolean> {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) {
      return false;
    }
    // On Linux without a keyring, Electron falls back to a hard-coded password ("basic_text").
    // That is obfuscation, not encryption, so it counts as unavailable.
    return this.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
  }

  async encrypt(plainText: string): Promise<Uint8Array> {
    return safeStorage.encryptStringAsync(plainText);
  }

  async decrypt(cipher: Uint8Array): Promise<{ plainText: string; shouldReEncrypt: boolean }> {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(cipher));
    return { plainText: result, shouldReEncrypt };
  }
}
