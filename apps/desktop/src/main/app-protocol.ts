import { pathToFileURL } from 'node:url';
import { net, protocol } from 'electron';
import { APP_HOST, APP_SCHEME, contentTypeFor, resolveAppPath } from './app-path.js';

export const APP_INDEX_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;

/**
 * Must run before the app's `ready` event. A standard, secure scheme gives the page a real
 * origin, so it can fetch the asset manifest and read back the pixels of its own images (needed
 * to recolour villager parts). From `file://` Chromium allows neither.
 */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
}

/**
 * Serves files under `rootDir` (the built renderer, with the art and sounds copied beside it)
 * and nothing else: any path that would leave the folder is refused. Sounds get their content
 * type from `contentTypeFor`.
 */
export function serveAppScheme(rootDir: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppPath(rootDir, request.url);
    if (!file) {
      return new Response('Not found', { status: 404 });
    }
    const response = await net.fetch(pathToFileURL(file).toString());
    const type = contentTypeFor(file);
    if (!type || !response.ok) {
      return response;
    }
    const headers = new Headers(response.headers);
    headers.set('Content-Type', type);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  });
}

