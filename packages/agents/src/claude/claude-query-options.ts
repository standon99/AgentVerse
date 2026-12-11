import type { CanUseTool, HookCallback, Options, PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import type { TrustLevel } from '@agentverse/protocol';
import type { PermissionBroker } from '../permission-broker.js';
import type { ClaudeSessionDeps } from './claude-session.js';
import { asRecord } from './claude-messages.js';
import { buildChildEnvironment } from './child-environment.js';
import { isLibraryTool, LIBRARY_SERVER, LIBRARY_SYSTEM_PROMPT, LIBRARY_TOOLS, libraryServer } from './library-tools.js';
import { trackClaudeProcess } from './spawn-claude.js';

/**
 * Transcripts are kept as long as the villager exists; the app deletes them with the villager.
 * Claude Code has no "never" value (0 fails validation, minimum 1, no maximum), so we pass
 * roughly a century through the `settings` option, which lands in the flag-settings layer and
 * applies even though no settings files are loaded.
 */
export const SESSION_RETENTION_DAYS = 36500;

/**
 * Permission mode per trust level. All three use `default` on purpose:
 * - Our PreToolUse hook runs for every call and returns an explicit allow, deny or ask from the
 *   trust policy, so the policy, not the mode, is the single approver.
 * - `acceptEdits` and `bypassPermissions` would add a second, coarser approver whose
 *   auto-approvals skip `canUseTool`; with `bypassPermissions` our hook's "ask" would also
 *   depend on undocumented interplay. Free rein is expressed by the policy allowing calls.
 * - `default` keeps manual approval through `canUseTool`, which can wait indefinitely; `dontAsk`
 *   would turn every "ask" into a denial, and `auto` depends on a classifier we do not control.
 */
export function permissionModeFor(trust: TrustLevel): PermissionMode {
  switch (trust) {
    case 'ask-always':
    case 'ask-risky':
    case 'free-rein':
      return 'default';
  }
}

/** Builds the isolated SDK query options used for both fresh and resumed sessions. */
export function buildQueryOptions(
  deps: ClaudeSessionDeps,
  apiKey: string,
  libraryOn: boolean,
  sessionId: string | undefined,
  stderr: (data: string) => void,
  canUseTool: CanUseTool,
): Options {
  const { profile, library } = deps;
  return {
    cwd: profile.workspaceDir,
    model: profile.model,
    env: buildChildEnvironment(deps.parentEnv, apiKey, deps.configDir),
    // Isolation: no user, project or local settings files, so neither the user's Claude Code
    // setup nor a workspace's .claude/settings.json can add rules, hooks or a key helper.
    settingSources: [],
    strictMcpConfig: true,
    settings: { cleanupPeriodDays: SESSION_RETENTION_DAYS },
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    includePartialMessages: true,
    thinking: { type: 'adaptive', display: 'summarized' },
    permissionMode: permissionModeFor(profile.trust),
    // The village has no question UI yet; without the tool Claude states its assumptions.
    disallowedTools: ['AskUserQuestion'],
    hooks: { PreToolUse: [{ hooks: [preToolUse(deps.permissions)], onFailure: 'block' }] },
    canUseTool,
    stderr,
    ...(deps.processIds ? { spawnClaudeCodeProcess: trackClaudeProcess(deps.processIds, stderr) } : {}),
    ...(sessionId !== undefined ? { resume: sessionId } : {}),
    ...(libraryOn && library !== undefined ? {
      // Two in-process tools that touch only the library, allowed without asking (see preToolUse).
      systemPrompt: { type: 'preset', preset: 'claude_code', append: LIBRARY_SYSTEM_PROMPT },
      mcpServers: { [LIBRARY_SERVER]: libraryServer(library, profile.id) },
      allowedTools: [...LIBRARY_TOOLS],
    } satisfies Partial<Options> : {}),
    ...(deps.executablePath !== undefined ? { pathToClaudeCodeExecutable: deps.executablePath } : {}),
    ...deps.extraOptions,
  };
}

/**
 * Runs for every tool call, including those a mode or allow rule would approve, so hard
 * denies always hold. "ask" hands the call to `canUseTool`, which waits for the user.
 */
function preToolUse(permissions: PermissionBroker): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    if (isLibraryTool(input.tool_name)) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'The village library tools touch only the library.' } };
    }
    const call = { toolName: input.tool_name, input: asRecord(input.tool_input) };
    const judgement = permissions.judge(call);
    if (judgement.verdict === 'deny') {
      const decision = permissions.recordAutomaticDenial(judgement);
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: decision.behavior === 'deny' ? (decision.message ?? 'Refused.') : 'Refused.',
        },
      };
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: judgement.verdict,
        permissionDecisionReason: `Village trust policy: ${judgement.verdict}`,
      },
    };
  };
}
