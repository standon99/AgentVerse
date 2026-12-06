import type { PathResolver } from './path-resolver.js';

export interface ToolDescription {
  /** Imperative, for approval cards: "Run: npm test", "Write notes.md". */
  readonly summary: string;
  /** Progressive, for speech bubbles: "Running: npm test", "Writing notes.md". */
  readonly activity: string;
  /** The full command, path and content preview, or URL. */
  readonly detail?: string;
}

const MAX_SUMMARY = 80;
const MAX_DETAIL = 2000;

/** Turns a tool call into words a person can read at a glance. */
export class ToolDescriber {
  constructor(private readonly paths: PathResolver) {}

  describe(toolName: string, input: Readonly<Record<string, unknown>>, workspaceDir: string): ToolDescription {
    const str = (key: string): string | undefined => {
      const v = input[key];
      return typeof v === 'string' && v.length > 0 ? v : undefined;
    };
    const shown = (raw: string | undefined): string =>
      raw === undefined ? '(no path)' : this.paths.display(this.paths.resolve(raw, workspaceDir), workspaceDir);

    switch (toolName) {
      case 'Read':
      case 'NotebookRead': {
        const p = shown(str('file_path') ?? str('notebook_path'));
        return { summary: `Read ${p}`, activity: `Reading ${p}` };
      }
      case 'Write': {
        const p = shown(str('file_path'));
        return { summary: `Write ${p}`, activity: `Writing ${p}`, detail: clip(`${p}\n\n${str('content') ?? ''}`) };
      }
      case 'Edit':
      case 'MultiEdit':
      case 'NotebookEdit': {
        const p = shown(str('file_path') ?? str('notebook_path'));
        const change = str('old_string') !== undefined ? `\n\n- ${str('old_string')}\n+ ${str('new_string') ?? ''}` : '';
        return { summary: `Edit ${p}`, activity: `Editing ${p}`, detail: clip(`${p}${change}`) };
      }
      case 'Glob': {
        const pattern = str('pattern') ?? '*';
        return { summary: `Find files: ${pattern}`, activity: `Looking for ${oneLine(pattern)}` };
      }
      case 'Grep': {
        const pattern = str('pattern') ?? '';
        return { summary: `Search files for: ${oneLine(pattern)}`, activity: `Searching for ${oneLine(pattern)}` };
      }
      case 'LS': {
        const p = shown(str('path') ?? workspaceDir);
        return { summary: `List ${p}`, activity: `Listing ${p}` };
      }
      case 'Bash':
      case 'PowerShell': {
        const command = str('command') ?? '';
        const description = str('description');
        return {
          summary: `Run: ${oneLine(command)}`,
          activity: `Running: ${oneLine(command)}`,
          detail: clip(description !== undefined ? `${command}\n\n${description}` : command),
        };
      }
      case 'WebFetch': {
        const url = str('url') ?? '';
        return { summary: `Fetch ${oneLine(url)}`, activity: `Fetching ${oneLine(url)}`, detail: clip(url) };
      }
      case 'WebSearch': {
        const q = str('query') ?? '';
        return { summary: `Search the web: ${oneLine(q)}`, activity: `Searching the web: ${oneLine(q)}` };
      }
      case 'Task':
      case 'Agent': {
        const d = str('description') ?? 'a subtask';
        return { summary: `Start a helper: ${oneLine(d)}`, activity: `Delegating: ${oneLine(d)}` };
      }
      case 'TodoWrite':
        return { summary: 'Update the to-do list', activity: 'Planning' };
      default:
        return {
          summary: `Use tool ${toolName}`,
          activity: `Using ${toolName}`,
          detail: clip(safeJson(input)),
        };
    }
  }
}

function oneLine(s: string): string {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > MAX_SUMMARY ? `${line.slice(0, MAX_SUMMARY - 1)}…` : line;
}

function clip(s: string): string {
  return s.length > MAX_DETAIL ? `${s.slice(0, MAX_DETAIL - 1)}…` : s;
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
