import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { CredentialStatus, KeyProvider } from '@agentverse/protocol';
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

/** Credential manager plus the one read path, which only the main process receives. */
export interface SecretStore extends CredentialManager {
  getApiKey(provider: KeyProvider): Promise<string | undefined>;
}

/**
 * Keeps each API key encrypted in its own file. Refuses to store anything when encryption is
 * unavailable, rather than falling back to plain text. Never logs the key.
 */
export class EncryptedFileSecretStore implements SecretStore {
  constructor(
    private readonly encryptor: Encryptor,
    private readonly files: Readonly<Record<KeyProvider, string>>,
  ) {}

  async status(): Promise<CredentialStatus> {
    const encryptionAvailable = await this.encryptor.isAvailable();
    return this.flags(encryptionAvailable, encryptionAvailable);
  }

  private async flags(encryptionAvailable: boolean, checkFiles: boolean): Promise<CredentialStatus> {
    const [anthropicFile, openaiFile] = await Promise.all([this.readCipher('anthropic'), this.readCipher('openai')]);
    const anthropic = checkFiles && anthropicFile !== undefined;
    const openai = checkFiles && openaiFile !== undefined;
    return { encryptionAvailable, anthropic, openai };
  }

  private pending: Promise<unknown> = Promise.resolve();

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.catch(() => {});
    return result;
  }

  save(provider: KeyProvider, key: string): Promise<CredentialStatus> {
    return this.serialize(() => this.saveKey(provider, key));
  }

  private async saveKey(provider: KeyProvider, key: string): Promise<CredentialStatus> {
    if (key.length === 0 || !(await this.encryptor.isAvailable())) {
      return this.status();
    }
    try {
      const cipher = await this.encryptor.encrypt(key);
      await this.writeCipher(provider, cipher);
    } catch {
      // The system refused (on macOS, the user denied access to the Keychain). Nothing is stored and
      // whatever was there before stays; the error is not logged because it could carry the secret.
      return this.flags(false, true);
    }
    return this.status();
  }

  clear(provider: KeyProvider): Promise<CredentialStatus> {
    return this.serialize(async () => {
      if (await this.encryptor.isAvailable()) await rm(this.files[provider], { force: true });
      return this.status();
    });
  }

  getApiKey(provider: KeyProvider): Promise<string | undefined> {
    return this.serialize(() => this.readKey(provider));
  }

  private async readKey(provider: KeyProvider): Promise<string | undefined> {
    const cipher = await this.readCipher(provider);
    if (!cipher || !(await this.encryptor.isAvailable())) {
      return undefined;
    }
    try {
      const { plainText, shouldReEncrypt } = await this.encryptor.decrypt(cipher);
      if (shouldReEncrypt) {
        // The OS rotated its key; store under the new one so future reads keep working.
        await this.writeCipher(provider, await this.encryptor.encrypt(plainText));
      }
      return plainText;
    } catch {
      // Unreadable (for example copied from another machine or user). Treat as absent; the
      // error itself is not logged because it could carry fragments of the secret.
      return undefined;
    }
  }

  private async readCipher(provider: KeyProvider): Promise<Uint8Array | undefined> {
    try {
      const data = await readFile(this.files[provider]);
      return data.length > 0 ? data : undefined;
    } catch {
      return undefined;
    }
  }

  private async writeCipher(provider: KeyProvider, cipher: Uint8Array): Promise<void> {
    const filePath = this.files[provider];
    await mkdir(dirname(filePath), { recursive: true });
    const temporary = `${filePath}.tmp`;
    // Owner-only permissions where the OS supports them; ignored on Windows.
    await writeFile(temporary, cipher, { mode: 0o600 });
    await rename(temporary, filePath);
  }
}
