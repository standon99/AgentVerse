import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { isInside } from './claude-code-sessions.js';
import type { ExportFiles, ExportRead, PickedExport } from '../../core/chat-import/chat-import-service.js';
import { parseClaudeExport } from '../../core/chat-import/claude-export.js';

/** A larger file is refused rather than read into memory. */
export const MAX_EXPORT_BYTES = 200 * 1024 * 1024;

export interface ClaudeExportFilesDeps {
  /** Shows the system's open-file dialog; undefined when the user cancels. The only source of paths. */
  readonly choose: () => Promise<string | undefined>;
  /** Folders a chosen file may not be in (the Claude Code folder, which holds credentials), checked on the resolved path. */
  readonly refuseInside: readonly string[];
  readonly realpath?: (path: string) => Promise<string>;
  readonly size?: (path: string) => Promise<number>;
  readonly read?: (path: string) => Promise<string>;
}

/** A claude.ai export's `conversations.json`, chosen by the user in the system's file dialog and parsed. */
export class ClaudeExportFiles implements ExportFiles {
  constructor(private readonly deps: ClaudeExportFilesDeps) {}

  async pick(): Promise<PickedExport> {
    const path = await this.deps.choose();
    if (path === undefined) return { ok: false, cancelled: true };
    const fileName = basename(path);
    if (extname(path).toLowerCase() === '.zip') {
      return { ok: false, reason: 'That is the export as a zip file. Extract it first, then choose the conversations.json file inside.' };
    }
    const reread = () => this.readExport(path, fileName);
    const parsed = await reread();
    return parsed.ok ? { ...parsed, fileName, reread } : parsed;
  }

  private async readExport(path: string, fileName: string): Promise<ExportRead> {
    try {
      const resolve = this.deps.realpath ?? realpath;
      const real = await resolve(path);
      const forbidden = await Promise.all(this.deps.refuseInside.map((dir) => resolve(dir).catch(() => dir)));
      if (forbidden.some((dir) => isInside(real, dir) || isInside(path, dir))) {
        return { ok: false, reason: `${fileName} is inside the Claude Code folder, which the village does not read. Choose the conversations.json from your claude.ai export.` };
      }
      const size = await (this.deps.size ?? fileSize)(real);
      if (size > MAX_EXPORT_BYTES) {
        return { ok: false, reason: `${fileName} is larger than 200 MB, which is more than the village reads. Choose a smaller export.` };
      }
      return parseClaudeExport(await (this.deps.read ?? readText)(real));
    } catch {
      return { ok: false, reason: `${fileName} could not be read.` };
    }
  }
}

async function fileSize(path: string): Promise<number> {
  return (await stat(path)).size;
}

function readText(path: string): Promise<string> {
  return readFile(path, { encoding: 'utf8', flag: 'r' });
}
