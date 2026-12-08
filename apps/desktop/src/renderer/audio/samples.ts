import type { AudioBufferLike } from './context.js';

/** The recorded sounds, by the paths `assets/manifest.json` gives them under `audio`. */
export const BIRDS_FILE = 'audio/birds.ogg';
export const CRICKETS_FILE = 'audio/crickets.mp3';
export const PICK_FILES = ['audio/pick.1.wav', 'audio/pick.2.wav', 'audio/pick.3.wav'] as const;
export const HAMMER_FILES = ['audio/hammer.1.ogg', 'audio/hammer.2.ogg'] as const;
export const SAMPLE_FILES: readonly string[] = [BIRDS_FILE, CRICKETS_FILE, ...PICK_FILES, ...HAMMER_FILES];

/** The slice of a `fetch` response the bank reads. */
export interface FetchedFile {
  readonly ok: boolean;
  readonly status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchFile = (url: string) => Promise<FetchedFile>;

export interface DecodingContext {
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
}

/**
 * Fetches and decodes each recorded sound once, in the background. With `fetch` and
 * `decodeAudioData` rather than an `<audio>` element, the page's Content-Security-Policy
 * needs no `media-src`. A file that fails is warned about once and stays missing, so the
 * sound that needs it is silent.
 */
export class SampleBank {
  private readonly buffers = new Map<string, AudioBufferLike>();
  private readonly pending = new Map<string, Promise<AudioBufferLike | undefined>>();

  /** @param base the URL the paths are relative to, normally `document.baseURI`. */
  constructor(
    private readonly ctx: DecodingContext,
    private readonly fetchFile: FetchFile,
    private readonly base: string,
  ) {}

  /** Starts loading every file not asked for yet. Never throws. */
  load(files: readonly string[]): void {
    for (const file of files) void this.loaded(file);
  }

  /** The decoded sound, or undefined while it loads or after it failed. */
  get(file: string): AudioBufferLike | undefined {
    return this.buffers.get(file);
  }

  /** Resolves to the decoded sound, or to undefined if it could not be loaded. */
  loaded(file: string): Promise<AudioBufferLike | undefined> {
    let pending = this.pending.get(file);
    if (!pending) {
      pending = this.decode(file);
      this.pending.set(file, pending);
    }
    return pending;
  }

  private async decode(file: string): Promise<AudioBufferLike | undefined> {
    try {
      const response = await this.fetchFile(new URL(file, this.base).toString());
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer());
      this.buffers.set(file, buffer);
      return buffer;
    } catch (error) {
      console.warn(`Could not load the sound ${file}, so it stays silent:`, error instanceof Error ? error.message : error);
      return undefined;
    }
  }
}
