import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EncryptedFileSecretStore, type Encryptor } from './secret-store.js';

/** Reverses the text, which is enough to tell stored bytes from the key. Can be told to refuse. */
class FakeEncryptor implements Encryptor {
  available = true;
  refuses = false;
  asked = 0;
  async isAvailable(): Promise<boolean> {
    return this.available;
  }
  async encrypt(plainText: string): Promise<Uint8Array> {
    this.asked++;
    if (this.refuses) throw new Error('access to the key store was refused');
    return new TextEncoder().encode([...plainText].reverse().join(''));
  }
  async decrypt(cipher: Uint8Array): Promise<{ plainText: string; shouldReEncrypt: boolean }> {
    this.asked++;
    if (this.refuses) throw new Error('access to the key store was refused');
    return { plainText: [...new TextDecoder().decode(cipher)].reverse().join(''), shouldReEncrypt: false };
  }
}

describe('EncryptedFileSecretStore', () => {
  const folders: string[] = [];
  const setup = async () => {
    const folder = await mkdtemp(join(tmpdir(), 'village-secret-'));
    folders.push(folder);
    const encryptor = new FakeEncryptor();
    const file = join(folder, 'secrets', 'key.bin');
    return { encryptor, file, store: new EncryptedFileSecretStore(encryptor, file) };
  };
  afterEach(async () => {
    for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
  });

  it('stores the key encrypted and reads it back', async () => {
    const { store, file } = await setup();
    expect(await store.status()).toEqual({ encryptionAvailable: true, hasApiKey: false });
    expect(await store.save('sk-test-123')).toEqual({ encryptionAvailable: true, hasApiKey: true });
    expect((await readFile(file)).toString()).not.toContain('sk-test-123');
    expect(await store.getApiKey()).toBe('sk-test-123');
    expect(await store.clear()).toEqual({ encryptionAvailable: true, hasApiKey: false });
    expect(await store.getApiKey()).toBeUndefined();
  });

  it('answers the status without asking the system to encrypt or decrypt anything', async () => {
    const { store, encryptor } = await setup();
    await store.save('sk-test-123');
    encryptor.asked = 0;
    await store.status();
    expect(encryptor.asked).toBe(0);
  });

  it('stores nothing when encryption is unavailable', async () => {
    const { store, encryptor } = await setup();
    encryptor.available = false;
    expect(await store.save('sk-test-123')).toEqual({ encryptionAvailable: false, hasApiKey: false });
    expect(encryptor.asked).toBe(0);
  });

  it('reports a refusal at save time instead of failing, and keeps what was stored before', async () => {
    const { store, encryptor } = await setup();
    encryptor.refuses = true;
    expect(await store.save('sk-new')).toEqual({ encryptionAvailable: false, hasApiKey: false });
    encryptor.refuses = false;
    await store.save('sk-old');
    encryptor.refuses = true;
    expect(await store.save('sk-new')).toEqual({ encryptionAvailable: false, hasApiKey: true });
    encryptor.refuses = false;
    expect(await store.getApiKey()).toBe('sk-old');
  });

  it('treats a key it is not allowed to read as absent', async () => {
    const { store, encryptor } = await setup();
    await store.save('sk-test-123');
    encryptor.refuses = true;
    expect(await store.getApiKey()).toBeUndefined();
  });
});
