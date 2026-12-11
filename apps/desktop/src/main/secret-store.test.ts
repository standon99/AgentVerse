import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
    const file = join(folder, 'secrets', 'anthropic-api-key.bin');
    return { encryptor, file, store: new EncryptedFileSecretStore(encryptor, { anthropic: file, openai: join(folder, 'secrets', 'openai-api-key.bin') }) };
  };
  afterEach(async () => {
    for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
  });

  it('stores the key encrypted and reads it back', async () => {
    const { store, file } = await setup();
    expect(await store.status()).toEqual({ encryptionAvailable: true, anthropic: false, openai: false });
    expect(await store.save('anthropic', 'sk-test-123')).toEqual({ encryptionAvailable: true, anthropic: true, openai: false });
    expect((await readFile(file)).toString()).not.toContain('sk-test-123');
    expect(await store.getApiKey('anthropic')).toBe('sk-test-123');
    expect(await store.clear('anthropic')).toEqual({ encryptionAvailable: true, anthropic: false, openai: false });
    expect(await store.getApiKey('anthropic')).toBeUndefined();
  });

  it('reads the original Anthropic file and keeps OpenAI separate', async () => {
    const { store, file, encryptor } = await setup();
    const oldKey = 'fake-' + 'legacy-key';
    const newKey = 'fake-' + 'openai-key';
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, await encryptor.encrypt(oldKey));
    expect(await store.getApiKey('anthropic')).toBe(oldKey);
    const status = await store.save('openai', newKey);
    expect(status).toEqual({ encryptionAvailable: true, anthropic: true, openai: true });
    expect(JSON.stringify(status)).not.toContain(oldKey);
    expect(JSON.stringify(status)).not.toContain(newKey);
    expect(await store.getApiKey('openai')).toBe(newKey);
    await store.clear('anthropic');
    expect(await store.getApiKey('anthropic')).toBeUndefined();
    expect(await store.getApiKey('openai')).toBe(newKey);
  });

  it('answers the status without asking the system to encrypt or decrypt anything', async () => {
    const { store, encryptor } = await setup();
    await store.save('anthropic', 'sk-test-123');
    encryptor.asked = 0;
    await store.status();
    expect(encryptor.asked).toBe(0);
  });

  it('stores nothing when encryption is unavailable', async () => {
    const { store, encryptor } = await setup();
    encryptor.available = false;
    expect(await store.save('anthropic', 'sk-test-123')).toEqual({ encryptionAvailable: false, anthropic: false, openai: false });
    expect(encryptor.asked).toBe(0);
  });

  it('reports a refusal at save time instead of failing, and keeps what was stored before', async () => {
    const { store, encryptor } = await setup();
    encryptor.refuses = true;
    expect(await store.save('anthropic', 'sk-new')).toEqual({ encryptionAvailable: false, anthropic: false, openai: false });
    encryptor.refuses = false;
    await store.save('anthropic', 'sk-old');
    encryptor.refuses = true;
    expect(await store.save('anthropic', 'sk-new')).toEqual({ encryptionAvailable: false, anthropic: true, openai: false });
    encryptor.refuses = false;
    expect(await store.getApiKey('anthropic')).toBe('sk-old');
  });

  it('treats a key it is not allowed to read as absent', async () => {
    const { store, encryptor } = await setup();
    await store.save('anthropic', 'sk-test-123');
    encryptor.refuses = true;
    expect(await store.getApiKey('anthropic')).toBeUndefined();
  });
});
