import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { CredentialStatus } from '@agent-village/protocol';
import type { CredentialManager } from '../core/ports.js';

/**
 * The operating system's secret encryption (DPAPI on Windows, Keychain on macOS, libsecret or
 * KWallet on Linux). Behind an interface so the store itself has no Electron or OS knowledge.
 */
export interface Encryptor {
  /**
   * False when no real OS-backed encryption exists; secrets must then not be stored. May answer
   * true without asking the system (macOS), in which case `encrypt` and `decrypt` are where a
   * refusal shows up.
   */
  isAvailable(): Promise<boolean>;
  /** Rejects when the system will not encrypt (for example the user refused access to the Keychain). */
  encrypt(plainText: string): Promise<Uint8Array>;
  decrypt(cipher: Uint8Array): Promise<{ readonly plainText: string; readonly shouldReEncrypt: boolean }>;
}

/** Credential manager plus the one read path, which only the agent runtime wiring receives. */
export interface SecretStore extends CredentialManager {
  getApiKey(): Promise<string | undefined>;
}

/**
 * Keeps the API key encrypted in a single file. Refuses to store anything when encryption is
 * unavailable, rather than falling back to plain text. Never logs the key.
 */
export class EncryptedFileSecretStore implements SecretStore {
  constructor(
    private readonly encryptor: Encryptor,
    private readonly filePath: string,
  ) {}

  async status(): Promise<CredentialStatus> {
    const encryptionAvailable = await this.encryptor.isAvailable();
    return { encryptionAvailable, hasApiKey: encryptionAvailable && (await this.readCipher()) !== undefined };
  }

  async save(key: string): Promise<CredentialStatus> {
    if (key.length === 0 || !(await this.encryptor.isAvailable())) {
      return this.status();
    }
    let cipher: Uint8Array;
    try {
      cipher = await this.encryptor.encrypt(key);
    } catch {
      // The system refused (on macOS, the user denied access to the Keychain). Nothing is stored and
      // whatever was there before stays; the error is not logged because it could carry the secret.
      return { encryptionAvailable: false, hasApiKey: (await this.readCipher()) !== undefined };
    }
    await this.writeCipher(cipher);
    return this.status();
  }

  async clear(): Promise<CredentialStatus> {
    await rm(this.filePath, { force: true });
    return this.status();
  }

  async getApiKey(): Promise<string | undefined> {
    const cipher = await this.readCipher();
    if (!cipher || !(await this.encryptor.isAvailable())) {
      return undefined;
    }
    try {
      const { plainText, shouldReEncrypt } = await this.encryptor.decrypt(cipher);
      if (shouldReEncrypt) {
        // The OS rotated its key; store under the new one so future reads keep working.
        await this.writeCipher(await this.encryptor.encrypt(plainText));
      }
      return plainText;
    } catch {
      // Unreadable (for example copied from another machine or user). Treat as absent; the
      // error itself is not logged because it could carry fragments of the secret.
      return undefined;
    }
  }

  private async readCipher(): Promise<Uint8Array | undefined> {
    try {
      const data = await readFile(this.filePath);
      return data.length > 0 ? data : undefined;
    } catch {
      return undefined;
    }
  }

  private async writeCipher(cipher: Uint8Array): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.tmp`;
    // Owner-only permissions where the OS supports them; ignored on Windows.
    await writeFile(temporary, cipher, { mode: 0o600 });
    await rename(temporary, this.filePath);
  }
}
