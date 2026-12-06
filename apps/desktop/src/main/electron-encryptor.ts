import { safeStorage } from 'electron';
import type { Encryptor } from './secret-store.js';

/**
 * Electron `safeStorage`, using the asynchronous API (the synchronous one is deprecated in
 * Electron 45). Must only be used after the app's `ready` event.
 */
export class ElectronSafeStorageEncryptor implements Encryptor {
  constructor(private readonly platform: NodeJS.Platform) {}

  async isAvailable(): Promise<boolean> {
    // A Mac always has a Keychain, and asking safeStorage about it makes macOS show its permission
    // prompt: at every launch, and again after every rebuild. While that prompt is unanswered the
    // app cannot exit (its main thread waits on the Keychain during Electron's own shutdown). So
    // the Keychain is left alone until a key is really saved or used, when the prompt makes sense
    // to the person seeing it. A refusal there is handled by the store.
    if (this.platform === 'darwin') {
      return true;
    }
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
