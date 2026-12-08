import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentTypeFor, resolveAppPath } from './app-path.js';

const root = join('C:', 'app', 'renderer');

describe('app scheme', () => {
  it('serves the recorded sounds with audio content types', () => {
    expect(contentTypeFor(join(root, 'audio', 'birds.ogg'))).toBe('audio/ogg');
    expect(contentTypeFor(join(root, 'audio', 'crickets.mp3'))).toBe('audio/mpeg');
    expect(contentTypeFor(join(root, 'audio', 'pick.1.wav'))).toBe('audio/wav');
    expect(contentTypeFor(join(root, 'audio', 'PICK.2.WAV'))).toBe('audio/wav');
  });

  it('leaves other files to Chromium', () => {
    expect(contentTypeFor(join(root, 'index.html'))).toBeUndefined();
    expect(contentTypeFor(join(root, 'manifest.json'))).toBeUndefined();
    expect(contentTypeFor(join(root, 'world', 'tree.png'))).toBeUndefined();
  });

  it('resolves sound paths inside the folder and refuses ones outside it', () => {
    expect(resolveAppPath(root, 'app://village/audio/pick.3.wav')).toBe(join(root, 'audio', 'pick.3.wav'));
    expect(resolveAppPath(root, 'app://village/audio/birds.ogg')).toBe(join(root, 'audio', 'birds.ogg'));
    expect(resolveAppPath(root, 'app://village/..%2f..%2fsecrets.wav')).toBeUndefined();
    expect(resolveAppPath(root, 'app://elsewhere/audio/birds.ogg')).toBeUndefined();
  });
});
