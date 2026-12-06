import { describe, expect, it } from 'vitest';
import type { TrustLevel } from '@agent-village/protocol';
import { PathResolver } from './path-resolver.js';
import { TrustPolicy, type TrustVerdict } from './trust-policy.js';

const LEVELS: readonly TrustLevel[] = ['ask-always', 'ask-risky', 'free-rein'];

/** Expected verdicts in LEVELS order: ask-always, ask-risky, free-rein. */
type Expectation = readonly [TrustVerdict, TrustVerdict, TrustVerdict];
const ALLOW: Expectation = ['allow', 'allow', 'allow'];
const ASK: Expectation = ['ask', 'ask', 'ask'];
const DENY: Expectation = ['deny', 'deny', 'deny'];
/** Routine write or command inside the workspace. */
const ROUTINE: Expectation = ['ask', 'allow', 'allow'];
/** Risky but inside the workspace. */
const RISKY_INSIDE: Expectation = ['ask', 'ask', 'allow'];

interface Case {
  readonly name: string;
  readonly tool: string;
  readonly input: Record<string, unknown>;
  readonly expect: Expectation;
  /** A substring expected among the judgement's reasons. */
  readonly reason?: string;
}

const POSIX = {
  resolver: new PathResolver('posix', '/home/u'),
  workspace: '/home/u/ws',
  protectedDirs: ['/home/u/.local/share/agent-village', '/home/u/.claude'],
};

const WIN = {
  resolver: new PathResolver('win32', 'C:\\Users\\U'),
  workspace: 'C:\\Users\\U\\ws',
  protectedDirs: ['C:\\Users\\U\\AppData\\Roaming\\agent-village', 'C:\\Users\\U\\.claude'],
};

const read = (file_path: string): Pick<Case, 'tool' | 'input'> => ({ tool: 'Read', input: { file_path } });
const write = (file_path: string): Pick<Case, 'tool' | 'input'> => ({ tool: 'Write', input: { file_path, content: 'x' } });
const bash = (command: string): Pick<Case, 'tool' | 'input'> => ({ tool: 'Bash', input: { command } });
const ps = (command: string): Pick<Case, 'tool' | 'input'> => ({ tool: 'PowerShell', input: { command } });

const POSIX_CASES: readonly Case[] = [
  // Reads
  { name: 'relative read inside', ...read('src/a.ts'), expect: ALLOW },
  { name: 'absolute read inside', ...read('/home/u/ws/src/a.ts'), expect: ALLOW },
  { name: 'read of the workspace root', ...read('/home/u/ws'), expect: ALLOW },
  { name: 'read via ..', ...read('../other/x.ts'), expect: ASK, reason: 'outside the workspace' },
  { name: 'traversal hidden in a path', ...read('src/../../other/x.ts'), expect: ASK },
  { name: 'sibling with the workspace as prefix', ...read('/home/u/wsother/a.ts'), expect: ASK },
  { name: 'case differs on POSIX', ...read('/home/u/WS/a.ts'), expect: ASK },
  { name: 'system file', ...read('/etc/passwd'), expect: ASK },
  { name: '.env inside', ...read('.env'), expect: RISKY_INSIDE, reason: 'credential' },
  { name: '.env.local inside', ...read('config/.env.local'), expect: RISKY_INSIDE },
  { name: '.env.example is a template', ...read('.env.example'), expect: ALLOW },
  { name: 'private key inside', ...read('deploy/server.pem'), expect: RISKY_INSIDE },
  { name: 'ssh key in home', ...read('~/.ssh/id_rsa'), expect: ASK, reason: 'credential' },
  { name: 'Claude config via ~', ...read('~/.claude/settings.json'), expect: DENY, reason: 'protected' },
  { name: 'Claude config via $HOME', ...read('$HOME/.claude/.credentials.json'), expect: DENY },
  { name: 'Claude config via traversal', ...read('../.claude/settings.json'), expect: DENY },
  { name: 'runtime data dir', ...read('/home/u/.local/share/agent-village/keys.db'), expect: DENY },
  // Writes
  { name: 'write inside', ...write('notes.md'), expect: ROUTINE },
  { name: 'edit inside', tool: 'Edit', input: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' }, expect: ROUTINE },
  { name: 'write outside', ...write('../x.md'), expect: ASK, reason: 'changes files outside' },
  { name: 'write to /tmp', ...write('/tmp/x'), expect: ASK },
  { name: 'workspace permission settings', ...write('.claude/settings.json'), expect: DENY, reason: 'permission settings' },
  { name: 'workspace local settings', ...write('.claude/settings.local.json'), expect: DENY },
  { name: 'git hook', tool: 'Edit', input: { file_path: '.git/hooks/pre-commit', old_string: 'a', new_string: 'b' }, expect: DENY },
  { name: 'husky hook', ...write('.husky/pre-push'), expect: DENY },
  { name: 'write into runtime data', ...write('/home/u/.local/share/agent-village/x'), expect: DENY },
  { name: 'file tool with no path', tool: 'Write', input: { content: 'x' }, expect: RISKY_INSIDE },
  // Commands
  { name: 'ls', ...bash('ls -la'), expect: ROUTINE },
  { name: 'git status', ...bash('git status'), expect: ROUTINE },
  { name: 'git log with -C', ...bash('git -C sub log --oneline'), expect: ROUTINE },
  { name: 'read-only pipeline', ...bash('cat src/a.ts | grep foo | wc -l'), expect: ROUTINE },
  { name: 'stderr to /dev/null', ...bash('ls missing 2>/dev/null'), expect: ROUTINE },
  { name: 'version query', ...bash('node --version'), expect: ROUTINE },
  { name: 'unknown command', ...bash('npm test'), expect: RISKY_INSIDE, reason: 'not on the read-only list' },
  { name: 'git commit', ...bash('git commit -m "x"'), expect: RISKY_INSIDE },
  { name: 'git branch -D', ...bash('git branch -D old'), expect: RISKY_INSIDE },
  { name: 'redirect into a file', ...bash('echo hi > out.txt'), expect: RISKY_INSIDE, reason: 'redirection' },
  { name: 'recursive delete', ...bash('rm -rf build'), expect: RISKY_INSIDE, reason: 'recursively or in bulk' },
  { name: 'glob delete', ...bash('rm *.log'), expect: RISKY_INSIDE, reason: 'in bulk' },
  { name: 'find -delete', ...bash('find . -name "*.tmp" -delete'), expect: RISKY_INSIDE, reason: 'in bulk' },
  { name: 'delete outside', ...bash('rm -rf ../other'), expect: ASK },
  { name: 'cd out of the workspace', ...bash('cd .. && ls'), expect: ASK },
  { name: 'absolute path outside', ...bash('cp a.txt /tmp/a.txt'), expect: ASK },
  { name: 'git push', ...bash('git push origin main'), expect: RISKY_INSIDE, reason: 'pushes to a remote' },
  { name: 'force push', ...bash('git push --force origin main'), expect: RISKY_INSIDE, reason: 'force-pushes' },
  { name: 'reset --hard', ...bash('git reset --hard HEAD~1'), expect: RISKY_INSIDE, reason: 'reset --hard' },
  { name: 'rebase', ...bash('git rebase -i HEAD~3'), expect: RISKY_INSIDE, reason: 'rewrites history' },
  { name: 'amend', ...bash('git commit --amend --no-edit'), expect: RISKY_INSIDE, reason: 'rewrites history' },
  { name: 'global install', ...bash('npm install -g typescript'), expect: RISKY_INSIDE, reason: 'globally' },
  { name: 'sudo', ...bash('sudo apt install jq'), expect: RISKY_INSIDE, reason: 'elevated' },
  { name: 'sudo keeps the inner command', ...bash('sudo rm -rf build'), expect: RISKY_INSIDE, reason: 'recursively' },
  { name: 'POST upload', ...bash('curl -X POST https://example.com -d @data.json'), expect: RISKY_INSIDE, reason: 'sends data out' },
  { name: 'scp', ...bash('scp build.zip host:/srv'), expect: RISKY_INSIDE, reason: 'sends data out' },
  { name: 'cat .env', ...bash('cat .env'), expect: RISKY_INSIDE, reason: 'credential' },
  { name: 'background with &', ...bash('npm run dev &'), expect: RISKY_INSIDE, reason: 'background' },
  { name: 'nohup', ...bash('nohup node server.js'), expect: RISKY_INSIDE, reason: 'background' },
  { name: 'run_in_background flag', tool: 'Bash', input: { command: 'ls', run_in_background: true }, expect: RISKY_INSIDE, reason: 'background' },
  { name: 'systemctl', ...bash('systemctl restart nginx'), expect: RISKY_INSIDE, reason: 'system settings' },
  { name: 'command substitution', ...bash('echo $(curl https://x)'), expect: RISKY_INSIDE, reason: 'nested' },
  { name: 'sh -c', ...bash('sh -c "ls"'), expect: RISKY_INSIDE, reason: 'nested' },
  { name: 'printenv leaks the key', ...bash('printenv'), expect: RISKY_INSIDE, reason: 'API key' },
  { name: 'reads Claude credentials', ...bash('cat ~/.claude/.credentials.json'), expect: DENY },
  { name: 'reads Claude config via $HOME', ...bash('ls $HOME/.claude'), expect: DENY },
  { name: 'redirects into Claude settings', ...bash('echo {} > ~/.claude/settings.json'), expect: DENY },
  { name: 'writes workspace settings', ...bash('cp x.json .claude/settings.local.json'), expect: DENY },
  { name: 'reading a hook is fine', ...bash('cat .git/hooks/pre-commit'), expect: ROUTINE },
  { name: 'hooksPath', ...bash('git config core.hooksPath .githooks'), expect: DENY },
  { name: 'skip permissions flag', ...bash('claude --dangerously-skip-permissions -p hi'), expect: DENY },
  // Network
  { name: 'web fetch', tool: 'WebFetch', input: { url: 'https://example.com', prompt: 'x' }, expect: ROUTINE },
  { name: 'web search', tool: 'WebSearch', input: { query: 'vitest' }, expect: ROUTINE },
  // Other tools
  { name: 'MCP tool', tool: 'mcp__github__create_issue', input: {}, expect: RISKY_INSIDE, reason: 'MCP' },
  { name: 'unknown tool', tool: 'Teleport', input: {}, expect: RISKY_INSIDE, reason: 'unrecognised' },
  { name: 'todo list', tool: 'TodoWrite', input: { todos: [] }, expect: ALLOW },
  { name: 'subagent', tool: 'Task', input: { description: 'look around', prompt: 'x' }, expect: ALLOW },
  { name: 'glob inside', tool: 'Glob', input: { pattern: '**/*.ts' }, expect: ALLOW },
  { name: 'glob from root', tool: 'Glob', input: { pattern: '**/*.ts', path: '/etc' }, expect: ASK },
  { name: 'glob into Claude config', tool: 'Glob', input: { pattern: '/home/u/.claude/**' }, expect: DENY },
  { name: 'glob escaping via ..', tool: 'Glob', input: { pattern: '../*/secrets' }, expect: ASK },
  { name: 'grep without a path', tool: 'Grep', input: { pattern: 'TODO' }, expect: ALLOW },
];

const WIN_CASES: readonly Case[] = [
  { name: 'backslash path inside', ...read('C:\\Users\\U\\ws\\src\\a.ts'), expect: ALLOW },
  { name: 'case-insensitive drive and folders', ...read('c:/users/u/WS/src/a.ts'), expect: ALLOW },
  { name: 'forward slashes relative', ...read('src/a.ts'), expect: ALLOW },
  { name: 'Git Bash drive path', ...read('/c/Users/U/ws/a.ts'), expect: ALLOW },
  { name: 'long-path prefix', ...read('\\\\?\\C:\\Users\\U\\ws\\a.ts'), expect: ALLOW },
  { name: 'sibling with the workspace as prefix', ...read('C:\\Users\\U\\wsother\\a.ts'), expect: ASK },
  { name: 'other drive', ...read('D:\\data\\a.txt'), expect: ASK },
  { name: 'backslash traversal', ...write('..\\..\\x.txt'), expect: ASK },
  { name: 'mixed traversal', ...read('src\\..\\..\\x'), expect: ASK },
  { name: 'Claude config upper-case', ...read('C:\\USERS\\u\\.CLAUDE\\settings.json'), expect: DENY },
  { name: 'Claude config via %USERPROFILE%', ...read('%USERPROFILE%\\.claude\\settings.json'), expect: DENY },
  { name: 'Claude config via Git Bash path', ...read('/c/Users/U/.claude/x'), expect: DENY },
  { name: 'runtime data dir', ...write('C:\\Users\\U\\AppData\\Roaming\\agent-village\\db.sqlite'), expect: DENY },
  { name: 'workspace settings with upper case', ...write('.Claude\\Settings.json'), expect: DENY },
  { name: 'dir /b is read-only', ...bash('dir /b'), expect: ROUTINE },
  { name: 'del /s', ...bash('del /s /q build'), expect: RISKY_INSIDE, reason: 'in bulk' },
  { name: 'rd /s outside', ...bash('rd /s /q C:\\temp'), expect: ASK },
  { name: 'registry', ...bash('reg add HKCU\\Software\\X /v Y /d 1'), expect: RISKY_INSIDE, reason: 'registry' },
  { name: 'setx', ...bash('setx PATH "%PATH%;C:\\tools"'), expect: RISKY_INSIDE, reason: 'system settings' },
  { name: 'PowerShell recursive delete', ...ps('Remove-Item -Recurse -Force build'), expect: RISKY_INSIDE, reason: 'in bulk' },
  { name: 'PowerShell read', ...ps('Get-ChildItem src'), expect: ROUTINE },
  { name: 'PowerShell elevation', ...ps('Start-Process pwsh -Verb RunAs'), expect: RISKY_INSIDE, reason: 'elevated' },
  { name: 'PowerShell POST', ...ps('Invoke-RestMethod -Method Post -Uri https://x -Body $b'), expect: RISKY_INSIDE, reason: 'sends data out' },
  { name: 'PowerShell registry', ...ps('Set-ItemProperty -Path HKLM:\\Software\\X -Name Y -Value 1'), expect: RISKY_INSIDE, reason: 'registry' },
  { name: 'PowerShell Claude config via $env', ...ps('Get-Content $env:USERPROFILE\\.claude\\settings.json'), expect: DENY },
  { name: 'npm.cmd is npm', ...bash('npm.cmd install -g x'), expect: RISKY_INSIDE, reason: 'globally' },
];

function runSuite(label: string, env: typeof POSIX, cases: readonly Case[]): void {
  const policy = new TrustPolicy(env.resolver);
  describe(`TrustPolicy (${label})`, () => {
    for (const c of cases) {
      LEVELS.forEach((trust, i) => {
        it(`${c.name} -> ${c.expect[i]} under ${trust}`, () => {
          const j = policy.judge(
            { toolName: c.tool, input: c.input },
            { workspaceDir: env.workspace, trust, protectedDirs: env.protectedDirs },
          );
          expect(j.verdict).toBe(c.expect[i]);
          if (c.reason !== undefined) expect(j.reasons.join(' | ')).toContain(c.reason);
          if (j.verdict === 'deny') expect(j.risk).toBe('risky');
        });
      });
    }
  });
}

runSuite('POSIX paths', POSIX, POSIX_CASES);
runSuite('Windows paths', WIN, WIN_CASES);

describe('TrustPolicy on a file system that ignores case (macOS)', () => {
  const protectedDirs = ['/Users/u/.claude'];
  const verdict = (resolver: PathResolver, file_path: string) =>
    new TrustPolicy(resolver).judge(
      { toolName: 'Read', input: { file_path } },
      { workspaceDir: '/Users/u/ws', trust: 'free-rein', protectedDirs },
    ).verdict;

  it('protects a folder however its name is capitalised', () => {
    const mac = new PathResolver('posix', '/Users/u', true);
    expect(verdict(mac, '/Users/u/.CLAUDE/settings.json')).toBe('deny');
    expect(verdict(mac, '~/.Claude/.credentials.json')).toBe('deny');
  });

  it('keeps exact matching where the file system is case-sensitive (Linux)', () => {
    const linux = new PathResolver('posix', '/Users/u');
    expect(verdict(linux, '/Users/u/.claude/settings.json')).toBe('deny');
    expect(verdict(linux, '/Users/u/.CLAUDE/settings.json')).not.toBe('deny');
  });
});

describe('TrustPolicy with a workspace inside a protected directory', () => {
  const policy = new TrustPolicy(WIN.resolver);
  const appData = 'C:\\Users\\U\\AppData\\Roaming\\Agent Village';
  const workspace = `${appData}\\villagers\\v1\\workspace`;
  const verdict = (file_path: string, workspaceDir = workspace, appDataDirs = [appData]) =>
    policy.judge(
      { toolName: 'Read', input: { file_path } },
      { workspaceDir, trust: 'free-rein', protectedDirs: [], appDataDirs },
    ).verdict;

  it('lets a villager use its own workspace', () => {
    expect(verdict('notes.md')).toBe('allow');
  });

  it('still denies the rest of the app data, including by traversal', () => {
    expect(verdict(`${appData}\\credentials\\anthropic-api-key.bin`)).toBe('deny');
    expect(verdict('..\\journal.jsonl')).toBe('deny');
    expect(verdict(`${appData}\\villagers\\v2\\workspace\\notes.md`)).toBe('deny');
  });

  it('does not exempt app data that sits inside the workspace', () => {
    expect(verdict(`${appData}\\villagers.json`, 'C:\\Users\\U')).toBe('deny');
  });
});

describe('TrustPolicy descriptions', () => {
  const policy = new TrustPolicy(POSIX.resolver);
  const judge = (tool: string, input: Record<string, unknown>) =>
    policy.judge({ toolName: tool, input }, { workspaceDir: POSIX.workspace, trust: 'ask-risky', protectedDirs: POSIX.protectedDirs });

  it('summarises a command', () => {
    const j = judge('Bash', { command: 'npm test', description: 'Run tests' });
    expect(j.summary).toBe('Run: npm test');
    expect(j.activity).toBe('Running: npm test');
    expect(j.detail).toContain('Run tests');
  });

  it('summarises a write with a workspace-relative path', () => {
    const j = judge('Write', { file_path: '/home/u/ws/docs/notes.md', content: 'hello' });
    expect(j.summary).toBe('Write docs/notes.md');
    expect(j.detail).toContain('hello');
  });

  it('shows an absolute path outside the workspace', () => {
    expect(judge('Read', { file_path: '/etc/hosts' }).summary).toBe('Read /etc/hosts');
  });

  it('keeps a long command to one short line', () => {
    const j = judge('Bash', { command: `echo ${'x'.repeat(200)}\nls` });
    expect(j.summary.length).toBeLessThanOrEqual(85);
    expect(j.summary).not.toContain('\n');
  });

  it('marks routine calls safe and risky ones risky', () => {
    expect(judge('Read', { file_path: 'a.ts' }).risk).toBe('safe');
    expect(judge('Bash', { command: 'rm -rf x' }).risk).toBe('risky');
  });
});

describe('PathResolver', () => {
  it('treats the parent itself as inside', () => {
    expect(POSIX.resolver.isInside('/home/u/ws', '/home/u/ws')).toBe(true);
    expect(POSIX.resolver.isInside('/home/u/ws/', '/home/u/ws')).toBe(true);
  });

  it('is not fooled by a directory named like ..', () => {
    expect(POSIX.resolver.isInside('/home/u/ws/..foo/a', '/home/u/ws')).toBe(true);
  });

  it('compares Windows paths case-insensitively and across separators', () => {
    expect(WIN.resolver.isInside('c:/USERS/u/ws/A.TS', 'C:\\Users\\U\\ws')).toBe(true);
    expect(WIN.resolver.isInside('D:\\Users\\U\\ws', 'C:\\Users\\U\\ws')).toBe(false);
  });

  it('expands home forms', () => {
    expect(POSIX.resolver.resolve('~/x', '/tmp')).toBe('/home/u/x');
    expect(POSIX.resolver.resolve('${HOME}/x', '/tmp')).toBe('/home/u/x');
    expect(WIN.resolver.resolve('%userprofile%\\x', 'C:\\tmp')).toBe('C:\\Users\\U\\x');
    expect(WIN.resolver.resolve('/d/data', 'C:\\tmp')).toBe('D:\\data');
  });
});
