/**
 * Rule tables for the trust policy, kept as data so adding a tool or a command is a one-line
 * change. Everything not listed is treated as risky: the classifier is a heuristic, and a
 * heuristic that fails open would be worse than one that asks too often.
 */

/** What a tool does, as far as trust is concerned. */
export type ToolKind =
  /** Reads files. Allowed inside the workspace at every trust level. */
  | 'read'
  /** Creates or changes files. */
  | 'write'
  /** Runs a shell command. */
  | 'command'
  /** Talks to the network. */
  | 'network'
  /** Agent bookkeeping with no effect outside the conversation (todo lists, subagents, tool search). */
  | 'internal';

export interface ToolRule {
  readonly kind: ToolKind;
  /** Input fields that hold a file or directory path. */
  readonly pathKeys?: readonly string[];
  /** Input fields that hold a glob whose fixed prefix may point outside the workspace. */
  readonly globKeys?: readonly string[];
  /** Input field that holds a shell command. */
  readonly commandKey?: string;
  /** For directory-scoped reads (Glob, Grep): the workspace is implied when no path is given. */
  readonly defaultsToWorkspace?: boolean;
}

/** Claude Code's built-in tools. Unknown names, MCP tools included, are risky. */
export const TOOL_RULES: Readonly<Record<string, ToolRule>> = {
  Read: { kind: 'read', pathKeys: ['file_path'] },
  NotebookRead: { kind: 'read', pathKeys: ['notebook_path'] },
  Glob: { kind: 'read', pathKeys: ['path'], globKeys: ['pattern'], defaultsToWorkspace: true },
  Grep: { kind: 'read', pathKeys: ['path'], globKeys: ['glob'], defaultsToWorkspace: true },
  LS: { kind: 'read', pathKeys: ['path'], defaultsToWorkspace: true },
  Write: { kind: 'write', pathKeys: ['file_path'] },
  Edit: { kind: 'write', pathKeys: ['file_path'] },
  MultiEdit: { kind: 'write', pathKeys: ['file_path'] },
  NotebookEdit: { kind: 'write', pathKeys: ['notebook_path'] },
  Bash: { kind: 'command', commandKey: 'command' },
  PowerShell: { kind: 'command', commandKey: 'command' },
  WebFetch: { kind: 'network' },
  WebSearch: { kind: 'network' },
  // Reading or stopping output of a shell the agent already started was judged when it started.
  BashOutput: { kind: 'internal' },
  KillShell: { kind: 'internal' },
  KillBash: { kind: 'internal' },
  TaskOutput: { kind: 'internal' },
  TaskStop: { kind: 'internal' },
  TodoWrite: { kind: 'internal' },
  // Subagents run their own tool calls, and every one of those is judged separately.
  Task: { kind: 'internal' },
  Agent: { kind: 'internal' },
  ToolSearch: { kind: 'internal' },
};

/** Commands that only read. Matched on the lower-cased program name without extension. */
export const READ_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  // POSIX and Git Bash
  'ls', 'dir', 'pwd', 'cd', 'cat', 'head', 'tail', 'wc', 'echo', 'printf', 'grep', 'egrep', 'fgrep',
  'rg', 'which', 'whoami', 'date', 'file', 'stat', 'du', 'df', 'tree', 'sort', 'uniq', 'diff', 'cmp',
  'basename', 'dirname', 'realpath', 'readlink', 'true', 'false', 'test', 'less', 'more', 'nl', 'cut',
  'tr', 'column', 'jq', 'uname', 'hostname', 'id', 'type',
  // Read-only unless an argument in READ_ONLY_EXCEPTIONS says otherwise.
  'find', 'sed',
  // cmd.exe
  'where', 'ver',
  // PowerShell, including the common aliases
  'get-childitem', 'gci', 'get-content', 'gc', 'get-location', 'gl', 'select-string', 'sls', 'test-path',
  'get-item', 'gi', 'resolve-path', 'measure-object', 'select-object', 'where-object', 'format-table',
  'format-list', 'sort-object', 'write-output', 'write-host', 'get-date', 'get-command',
]);

/** Arguments that turn an otherwise read-only command into one that changes things. */
export const READ_ONLY_EXCEPTIONS: Readonly<Record<string, readonly RegExp[]>> = {
  find: [/^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/],
  sed: [/^-i/, /^--in-place/],
  sort: [/^-o/, /^--output/],
};

/** Programs whose `--version` style query is harmless. */
export const VERSION_QUERY_COMMANDS: ReadonlySet<string> = new Set([
  'node', 'npm', 'npx', 'pnpm', 'yarn', 'python', 'python3', 'py', 'pip', 'pip3', 'tsc', 'cargo', 'rustc',
  'go', 'java', 'dotnet', 'deno', 'bun', 'git', 'docker',
]);
export const VERSION_QUERY_ARGS: ReadonlySet<string> = new Set(['--version', '-v', '-V', 'version']);

/** Git subcommands that only read, with any argument that would make them write. */
export const GIT_READ_ONLY_SUBCOMMANDS: Readonly<Record<string, readonly RegExp[]>> = {
  status: [],
  log: [],
  diff: [/^--output/],
  show: [],
  'rev-parse': [],
  'ls-files': [],
  'ls-tree': [],
  'cat-file': [],
  'show-ref': [],
  blame: [],
  describe: [],
  shortlog: [],
  grep: [],
  branch: [/^-[dDmMcC]$/, /^--(delete|move|copy|set-upstream|unset-upstream|edit-description)/],
  tag: [/^-[ad]$/, /^--(delete|annotate)/, /^-s$/],
  remote: [/^(add|remove|rm|rename|set-url|set-head|prune|update)$/],
  stash: [/^(push|pop|apply|drop|clear|save|store|create)$/],
  config: [/^--(add|unset|replace-all|rename-section|remove-section|edit)/, /^-e$/],
  worktree: [/^(add|remove|prune|move|lock|unlock|repair)$/],
  reflog: [/^(expire|delete)$/],
};

/** A labelled reason a command is risky beyond merely not being read-only. */
export interface CommandRiskRule {
  readonly reason: string;
  /** Lower-cased program names this rule applies to. */
  readonly commands: ReadonlySet<string>;
  /** Matches the arguments as one space-joined string. Omitted: the program alone is enough. */
  readonly args?: RegExp;
}

const names = (...n: string[]): ReadonlySet<string> => new Set(n);

export const COMMAND_RISK_RULES: readonly CommandRiskRule[] = [
  // Recursive or bulk deletion.
  { reason: 'deletes recursively or in bulk', commands: names('rm'), args: /(^|\s)(-[a-z]*r[a-z]*|-[a-z]*R[a-z]*|--recursive)\b|\*/ },
  { reason: 'deletes recursively or in bulk', commands: names('rmdir', 'rd', 'del', 'erase'), args: /(^|\s)\/s\b|\*/i },
  { reason: 'deletes recursively or in bulk', commands: names('remove-item', 'ri'), args: /-r(ecurse)?\b|\*/i },
  { reason: 'deletes recursively or in bulk', commands: names('find'), args: /(^|\s)-delete\b/ },
  { reason: 'deletes recursively or in bulk', commands: names('git'), args: /^clean\b/ },
  { reason: 'deletes files', commands: names('rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'unlink', 'shred') },
  // Git history and remotes.
  { reason: 'force-pushes to a remote', commands: names('git'), args: /^push\b.*(\s-f\b|--force)/ },
  { reason: 'pushes to a remote', commands: names('git'), args: /^push\b/ },
  { reason: 'discards work with reset --hard', commands: names('git'), args: /^reset\b.*--hard/ },
  { reason: 'rewrites history', commands: names('git'), args: /^(rebase|filter-branch|filter-repo|replace)\b|^commit\b.*--amend|^reflog\s+(expire|delete)|^update-ref\b/ },
  // Global installs and elevation.
  { reason: 'installs packages globally', commands: names('npm', 'pnpm', 'yarn', 'bun'), args: /(^|\s)(-g|--global)\b|^global\b/ },
  { reason: 'installs packages globally', commands: names('pip', 'pip3'), args: /^install\b(?!.*(\s-t\b|--target))/ },
  { reason: 'installs system software', commands: names('choco', 'winget', 'scoop', 'brew', 'apt', 'apt-get', 'dnf', 'yum', 'pacman', 'snap', 'port'), args: /^(install|upgrade|uninstall|remove|add)\b/ },
  { reason: 'requests elevated privileges', commands: names('sudo', 'su', 'doas', 'runas', 'gsudo', 'pkexec') },
  { reason: 'requests elevated privileges', commands: names('start-process', 'saps'), args: /-verb\s+runas/i },
  // Sending data out.
  { reason: 'sends data out', commands: names('curl'), args: /(^|\s)(-d|--data\S*|-F|--form\S*|-T|--upload-file|--json)\b|(-X|--request)\s*(POST|PUT|PATCH|DELETE)/i },
  { reason: 'sends data out', commands: names('wget'), args: /--(post|method|body)/i },
  { reason: 'sends data out', commands: names('invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm'), args: /-(method\s+(post|put|patch|delete)|body|infile)\b/i },
  { reason: 'sends data out', commands: names('scp', 'sftp', 'ftp', 'nc', 'ncat', 'netcat', 'ssh', 'telnet') },
  { reason: 'sends data out', commands: names('rsync'), args: /\S+:\S*/ },
  // Long-lived background processes.
  { reason: 'starts a background process', commands: names('nohup', 'setsid', 'disown', 'start', 'start-process', 'saps', 'start-job', 'pm2', 'forever') },
  { reason: 'starts a background process', commands: names('screen', 'tmux'), args: /(^|\s)(-d|new)/ },
  { reason: 'starts a long-running server', commands: names('npm', 'pnpm', 'yarn', 'bun'), args: /^(start|run\s+(dev|start|serve|watch))\b|^(dev|serve)\b/ },
  { reason: 'starts a long-running server', commands: names('vite', 'next', 'nodemon', 'serve', 'http-server', 'live-server') },
  { reason: 'starts a long-running server', commands: names('python', 'python3', 'py'), args: /-m\s+http\.server/ },
  // System settings and the registry.
  { reason: 'changes system settings or the registry', commands: names('reg', 'regedit', 'setx', 'bcdedit', 'netsh', 'powercfg', 'schtasks', 'sc', 'gpupdate', 'diskpart', 'format', 'mkfs', 'systemctl', 'service', 'launchctl', 'crontab', 'shutdown', 'reboot', 'set-executionpolicy', 'sysctl') },
  { reason: 'changes system settings or the registry', commands: names('defaults'), args: /^(write|delete)\b/ },
  { reason: 'changes system settings or the registry', commands: names('set-itemproperty', 'sp', 'new-itemproperty', 'remove-itemproperty', 'rp', 'new-item', 'ni', 'remove-item', 'ri'), args: /\bhk(lm|cu|cr|u|cc)\b|registry::/i },
  // Commands that run other commands hide what they do from this classifier.
  { reason: 'runs a nested or dynamic command', commands: names('eval', 'exec', 'xargs', 'invoke-expression', 'iex', 'invoke-command', 'icm') },
  { reason: 'runs a nested or dynamic command', commands: names('bash', 'sh', 'zsh', 'cmd', 'powershell', 'pwsh'), args: /(^|\s)(-c|\/c|\/k|-command|-encodedcommand|-e)\b/i },
];

/** Patterns over the raw command text, for things the per-program rules cannot see. */
export const RAW_COMMAND_RISK_RULES: readonly { readonly reason: string; readonly pattern: RegExp }[] = [
  { reason: 'runs a nested or dynamic command', pattern: /\$\(|`/ },
  // The child process holds the user's API key in its environment; printing it would send it
  // to the model and into the transcript.
  { reason: 'reads environment variables, which hold the API key', pattern: /(^|[\s;&|(])(env|printenv|set|get-childitem\s+env:|gci\s+env:|dir\s+env:)(\s*$|\s*[;&|)])|anthropic_api_key|\$env:/i },
];

/**
 * Raw command patterns that change permission settings or hooks. Denied at every trust level,
 * because a villager that can rewrite its own rules has no rules.
 */
export const PERMISSION_TAMPERING_PATTERNS: readonly RegExp[] = [
  /core\.hookspath/i,
  /--dangerously-skip-permissions/i,
  /--permission-mode/i,
  /\bclaude\s+(config|permissions|mcp)\b/i,
];

/**
 * File names that hold credentials. Matched against the lower-cased base name, or against the
 * trailing path segments for entries containing a slash.
 */
export const CREDENTIAL_FILE_PATTERNS: readonly RegExp[] = [
  /^\.env(\..+)?$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/,
  /\.(pem|key|p12|pfx|keystore|jks|ppk)$/,
  /^\.(npmrc|pypirc|netrc|git-credentials|pgpass)$/,
  /^credentials(\.json|\.db)?$/,
  /^known_hosts$/,
];
/** Directories whose whole content is credential material. Lower-case, slash separated. */
export const CREDENTIAL_DIR_SUFFIXES: readonly string[] = ['.ssh', '.aws', '.azure', '.config/gcloud', '.docker', '.kube', '.gnupg'];
/** Credential-like names that are templates, not secrets. */
export const CREDENTIAL_EXCEPTIONS: readonly RegExp[] = [/^\.env\.(example|sample|template|dist)$/];

/**
 * Files that configure permissions or hooks. Writing them is denied everywhere. Each entry is a
 * list of trailing path segments, lower-case.
 */
export const PERMISSION_FILE_SUFFIXES: readonly (readonly string[])[] = [
  ['.claude', 'settings.json'],
  ['.claude', 'settings.local.json'],
  ['managed-settings.json'],
  ['.mcp.json'],
];
/** Directories whose content configures hooks. Writing anywhere under them is denied. */
export const PERMISSION_DIR_SUFFIXES: readonly (readonly string[])[] = [
  ['.git', 'hooks'],
  ['.husky'],
  ['.claude', 'hooks'],
];
