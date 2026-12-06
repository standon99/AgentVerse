import type { Plugin } from 'vite';

/**
 * The renderer's Content-Security-Policy lives in a meta tag in index.html, so it applies the
 * same way to the packaged file:// page and to the plain-browser preview.
 *
 * The Vite dev server needs two things the strict policy forbids: a WebSocket back to the
 * server for hot reload, and inline <style> tags for CSS it injects. This plugin relaxes
 * exactly those two directives while serving, and leaves the built page untouched.
 */
export function cspPlugin(): Plugin {
  return {
    name: 'agent-village:dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html
        .replace("connect-src 'self'", "connect-src 'self' ws://localhost:* ws://127.0.0.1:*")
        .replace("style-src 'self'", "style-src 'self' 'unsafe-inline'");
    },
  };
}
