import { extname, isAbsolute, join, normalize, relative } from 'node:path';

/** The built village page is served from `app://village/`, a proper origin of its own. */
export const APP_SCHEME = 'app';
export const APP_HOST = 'village';

/** Finds the window icon in Vite's public folder or beside the built renderer. */
export function windowIconPath(mainDir: string, devServerUrl: string | undefined): string {
  return join(mainDir, devServerUrl ? '../../../../assets' : '../renderer', 'app-icon', 'icon.png');
}

/**
 * Content types the app scheme sets itself, by extension: the recorded sounds, which the page
 * fetches and decodes. Other files keep the type Chromium gives a local file.
 */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

/** The content type to serve `file` with, or undefined to keep Chromium's own. */
export function contentTypeFor(file: string): string | undefined {
  return CONTENT_TYPES[extname(file).toLowerCase()];
}

/** The file an `app://village/...` URL names inside `rootDir`, or undefined when it is outside or malformed. */
export function resolveAppPath(rootDir: string, url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) {
    return undefined;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return undefined;
  }
  const file = normalize(join(rootDir, pathname));
  const inside = relative(rootDir, file);
  if (inside.length === 0 || inside.startsWith('..') || isAbsolute(inside)) {
    return undefined;
  }
  return file;
}
