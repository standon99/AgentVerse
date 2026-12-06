/**
 * Builds the complete environment for a spawned Claude Code process.
 *
 * The SDK's `env` option replaces the child's environment rather than merging with it, so we
 * start from a copy of the parent's and then remove every variable whose name starts with
 * ANTHROPIC_ or CLAUDE (case-insensitive: Windows names are). That drops other keys, base URLs,
 * OAuth tokens, CLAUDE_CONFIG_DIR and Claude Code's own markers. Then we set exactly two:
 * the user's key, and an app-owned config directory. Without the second, a child could fall back
 * to the user's own Claude Code login, settings and session history.
 */
export function buildChildEnvironment(
  parent: Readonly<Record<string, string | undefined>>,
  apiKey: string,
  configDir: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(parent)) {
    if (value === undefined) continue;
    const upper = name.toUpperCase();
    if (upper.startsWith('ANTHROPIC_') || upper.startsWith('CLAUDE')) continue;
    env[name] = value;
  }
  env['ANTHROPIC_API_KEY'] = apiKey;
  env['CLAUDE_CONFIG_DIR'] = configDir;
  return env;
}
