/** Recognises credential failures so the village can show the right guidance. */
export function looksLikeAuthFailure(text: string): boolean {
  return /invalid (x-)?api.?key|authentication|unauthori[sz]ed|\b401\b|not logged in|api key.*(invalid|not valid)/i.test(text);
}

/** Adds the child's recent diagnostics when a query fails. */
export function withStderr(message: string, tail: readonly string[]): string {
  return tail.length === 0 ? message : `${message}\n${tail.slice(-5).join('\n')}`;
}

/** Extracts the message from a query or process failure. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
