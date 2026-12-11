import { readManifest, type AssetManifest } from './manifest.js';

/**
 * Loads the art: the manifest and the images it names. Everything sits in the page's public
 * folder (`assets/` of the repository), so the same relative URLs work on the Vite dev server,
 * in the browser preview and in the built app's `app://village/`. Images are fetched once and
 * shared.
 */
export class AssetLoader {
  private readonly images = new Map<string, Promise<HTMLImageElement>>();
  private readonly parts = new Map<string, { image: Promise<ImageBitmap>; users: number }>();
  private manifestPromise: Promise<AssetManifest> | undefined;

  /** @param base the URL the asset paths are relative to, normally `document.baseURI`. */
  constructor(private readonly base: string) {}

  manifest(): Promise<AssetManifest> {
    this.manifestPromise ??= fetch(this.url('manifest.json'))
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Could not load the asset manifest (${response.status})`);
        }
        return response.json() as Promise<unknown>;
      })
      .then((raw) => readManifest(raw));
    return this.manifestPromise;
  }

  /** A decoded image from a manifest path such as `world/features/tree.pine.png`. */
  image(path: string): Promise<HTMLImageElement> {
    let pending = this.images.get(path);
    if (!pending) {
      pending = this.loadImage(path);
      this.images.set(path, pending);
    }
    return pending;
  }

  /**
   * Shares decoded character parts only while a composition is using them, and frees each one's
   * pixels as soon as the last user is done. Part sheets are large (576 x 1792, about 4 MiB
   * decoded) and there are hundreds, so they are decoded into ImageBitmaps rather than image
   * elements: Chromium keeps a decoded copy of every image element it draws in its own image
   * cache (and, for a canvas on the GPU, in the GPU process too) long after the element is gone,
   * while an ImageBitmap holds its pixels itself and `close()` frees them at once.
   */
  borrowPart(path: string): { image: Promise<ImageBitmap>; release: () => void } {
    const part = this.parts.get(path) ?? { image: this.bitmap(path), users: 0 };
    this.parts.set(path, part);
    part.users++;
    return {
      image: part.image,
      release: () => {
        if (--part.users > 0) return;
        this.parts.delete(path);
        void part.image.then((bitmap) => bitmap.close(), () => undefined);
      },
    };
  }

  /**
   * A freshly decoded copy of an image, not shared and not kept: the caller closes it when done.
   * For pictures that are only copied somewhere else (into an atlas), so their decoded pixels go
   * as soon as they are copied rather than staying in Chromium's image cache.
   */
  async bitmap(path: string): Promise<ImageBitmap> {
    const url = this.url(path);
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`status ${response.status}`);
      return await createImageBitmap(await response.blob());
    } catch {
      throw new Error(`Could not load the image ${path}`);
    }
  }

  private async loadImage(path: string): Promise<HTMLImageElement> {
    const image = new Image();
    image.decoding = 'async';
    image.src = this.url(path);
    try {
      await image.decode();
    } catch {
      throw new Error(`Could not load the image ${path}`);
    }
    return image;
  }

  private url(path: string): string {
    // Paths come from our own manifest, but are still kept inside the asset folder.
    if (path.includes('..') || path.startsWith('/') || /^[a-z]+:/i.test(path)) {
      throw new Error(`Refusing an asset path outside the asset folder: ${path}`);
    }
    return new URL(path, this.base).toString();
  }
}
