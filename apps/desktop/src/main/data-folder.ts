import { existsSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import type { PlatformPath } from 'node:path';

const CURRENT_DATA_FOLDER = 'AgentVerse';
/** The app's earlier name. */
const EARLIER_DATA_FOLDER = 'Agent Village';

/**
 * Where `workspaceDir` is after the data folder moves from `earlier` to `current`.
 * A path that is `earlier` or lies inside it (a real child, judged with `paths.sep`) is
 * rewritten; a sibling such as `Agent Village 2` or `Agent Villagers` is returned unchanged.
 * `path.win32` compares without regard to case.
 */
export function relocatedWorkspaceDir(workspaceDir: string, earlier: string, current: string, paths: PlatformPath): string {
  const relative = paths.relative(earlier, workspaceDir);
  if (relative === '') return current;
  if (relative === '..' || relative.startsWith(`..${paths.sep}`) || paths.isAbsolute(relative)) return workspaceDir;
  return paths.join(current, relative);
}

/** Where the app keeps its data, after carrying over a folder left by the app's earlier name. */
export function resolveDataFolder(options: {
  readonly appDataDir: string;
  readonly override: string | undefined;
  readonly log?: (message: string) => void;
}): string {
  if (options.override !== undefined && options.override !== '') {
    return path.resolve(options.override);
  }
  const current = path.join(options.appDataDir, CURRENT_DATA_FOLDER);
  const earlier = path.join(options.appDataDir, EARLIER_DATA_FOLDER);
  const log = options.log ?? (() => undefined);
  try {
    if (holdsVillage(current) || !holdsVillage(earlier)) return current;
    if (existsSync(current)) {
      if (!isEmptyDirectory(current)) {
        log(`The ${CURRENT_DATA_FOLDER} data folder already exists and is not empty, so the earlier folder will keep being used.`);
        return earlier;
      }
      rmdirSync(current);
    }
    try {
      // One rename. Copying a folder the earlier app may still have open would risk a half copy.
      renameSync(earlier, current);
    } catch (error) {
      log(`Could not rename the earlier data folder (${errorCode(error)}), so it will keep being used.`);
      return earlier;
    }
    rewriteWorkspaceDirs(current, earlier, log);
    return current;
  } catch (error) {
    log(`Could not carry the earlier data folder over (${errorCode(error)}).`);
    if (holdsVillage(earlier) && !holdsVillage(current)) return earlier;
    return current;
  }
}

/** A folder holds a village when it contains the profile list or the world. */
function holdsVillage(dir: string): boolean {
  return existsSync(path.join(dir, 'villagers.json')) || existsSync(path.join(dir, 'world.json'));
}

function isEmptyDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory() && readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}

/**
 * Rewrites workspace paths that moved with the data folder, and forgets the Claude sessions that
 * ran in them. A missing file means the village
 * was recognized from `world.json` alone. Anything that cannot be read or is not a list of
 * villager objects is left byte for byte.
 */
function rewriteWorkspaceDirs(current: string, earlier: string, log: (message: string) => void): void {
  const file = path.join(current, 'villagers.json');
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return;
    log(`Could not read villagers.json (${errorCode(error)}); left it unchanged.`);
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    log('villagers.json is not valid JSON; left it unchanged.');
    return;
  }
  if (!isVillagerList(parsed)) {
    log('villagers.json has an unexpected shape; left it unchanged.');
    return;
  }
  let changed = false;
  const updated = parsed.map((villager) => {
    const dir = villager['workspaceDir'];
    if (typeof dir !== 'string') return villager;
    const relocated = relocatedWorkspaceDir(dir, earlier, current, path);
    if (relocated === dir) return villager;
    changed = true;
    const moved: Record<string, unknown> = { ...villager, workspaceDir: relocated };
    // Claude Code files a conversation under the folder it ran in, so a session from the old path
    // cannot be resumed. Without the id the villager starts a new session and keeps its journal.
    if (villager['providerId'] === 'claude') delete moved['sessionId'];
    return moved;
  });
  if (!changed) return;
  const temporary = `${file}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
    renameSync(temporary, file);
  } catch (error) {
    log(`Could not update workspace paths in villagers.json (${errorCode(error)}); left it unchanged.`);
    try {
      rmSync(temporary, { force: true });
    } catch {
      // The original file is still the one that was renamed into place.
    }
  }
}

function isVillagerList(value: unknown): value is readonly Record<string, unknown>[] {
  return Array.isArray(value) && value.every(isVillagerRecord);
}

function isVillagerRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const dir = (value as Record<string, unknown>)['workspaceDir'];
  return dir === undefined || typeof dir === 'string';
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return 'unknown';
}
