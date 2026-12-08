import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAKE_BASE, FakeContext, fakeFetch, settle } from './fake-context.js';
import { BIRDS_FILE, CRICKETS_FILE, HAMMER_FILES, PICK_FILES, SAMPLE_FILES, SampleBank } from './samples.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sample bank', () => {
  it('fetches and decodes each file once, relative to the page', async () => {
    const { fetchFile, urls } = fakeFetch();
    const bank = new SampleBank(new FakeContext(), fetchFile, FAKE_BASE);
    bank.load(SAMPLE_FILES);
    bank.load(SAMPLE_FILES);
    expect(bank.get(BIRDS_FILE)).toBeUndefined();
    await settle();
    expect(urls).toEqual(SAMPLE_FILES.map((file) => `app://village/${file}`));
    expect(bank.get(BIRDS_FILE)?.duration).toBe(30.69);
    expect((await bank.loaded(CRICKETS_FILE))?.duration).toBe(11.45);
    expect(urls).toHaveLength(SAMPLE_FILES.length);
  });

  it('leaves a file that fails silent, warning once and throwing nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { fetchFile, urls } = fakeFetch({ [BIRDS_FILE]: 30.69 });
    const ctx = new FakeContext();
    ctx.decodeAudioData = () => Promise.reject(new Error('bad data'));
    const bank = new SampleBank(ctx, fetchFile, FAKE_BASE);
    bank.load([BIRDS_FILE, CRICKETS_FILE]);
    bank.load([BIRDS_FILE, CRICKETS_FILE]);
    await settle();
    expect(await bank.loaded(CRICKETS_FILE)).toBeUndefined();
    expect(bank.get(BIRDS_FILE)).toBeUndefined();
    expect(bank.get(CRICKETS_FILE)).toBeUndefined();
    expect(urls).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(2);
    const warned = warn.mock.calls.map((call) => call.join(' ')).sort();
    expect(warned).toEqual([
      `Could not load the sound ${BIRDS_FILE}, so it stays silent: bad data`,
      `Could not load the sound ${CRICKETS_FILE}, so it stays silent: HTTP 404`,
    ]);
  });

  it('names the same files as the asset manifest', () => {
    const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../../../assets/manifest.json'), 'utf8')) as {
      audio: Record<string, { file?: string; files?: string[] }>;
    };
    expect(manifest.audio.birds?.file).toBe(BIRDS_FILE);
    expect(manifest.audio.crickets?.file).toBe(CRICKETS_FILE);
    expect(manifest.audio.pick?.files).toEqual([...PICK_FILES]);
    expect(manifest.audio.hammer?.files).toEqual([...HAMMER_FILES]);
  });
});
