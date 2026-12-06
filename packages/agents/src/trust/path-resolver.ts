import * as path from 'node:path';

export type PathFlavor = 'win32' | 'posix';

/**
 * Resolves the paths a tool call mentions and answers containment questions.
 *
 * The flavor is explicit rather than taken from `process.platform` so the Windows rules can be
 * tested on any machine and vice versa. Nothing here touches the file system: symlinks are not
 * followed, which is a known limit of rule-based confinement (see the phase 0 notes on the
 * missing sandbox).
 */
export class PathResolver {
  private readonly api: path.PlatformPath;

  constructor(
    readonly flavor: PathFlavor,
    private readonly homeDir: string,
    /**
     * Whether "Docs" and "docs" name the same folder. True on Windows and on macOS, whose
     * volumes ignore case by default. Getting this wrong in the strict direction would let
     * "~/.CLAUDE" slip past a rule protecting "~/.claude"; treating a case-sensitive volume as
     * insensitive only protects a little more than needed.
     */
    private readonly ignoreCase: boolean = flavor === 'win32',
  ) {
    this.api = flavor === 'win32' ? path.win32 : path.posix;
  }

  static forCurrentPlatform(homeDir: string): PathResolver {
    const flavor: PathFlavor = process.platform === 'win32' ? 'win32' : 'posix';
    return new PathResolver(flavor, homeDir, process.platform === 'win32' || process.platform === 'darwin');
  }

  /** Absolute, normalized form of `raw`, with relative paths taken against `baseDir`. */
  resolve(raw: string, baseDir: string): string {
    return this.api.resolve(this.api.resolve(baseDir), this.expand(stripQuotes(raw.trim())));
  }

  /** True when `candidate` is `parent` itself or anything below it. */
  isInside(candidate: string, parent: string): boolean {
    const child = this.comparable(candidate);
    const root = this.comparable(parent);
    const rel = this.api.relative(root, child);
    if (rel === '') return true;
    if (this.api.isAbsolute(rel)) return false; // Another drive on Windows.
    return rel !== '..' && !rel.startsWith(`..${this.api.sep}`);
  }

  /** How a path is shown to a person: relative inside the workspace, absolute outside. */
  display(absolute: string, workspaceDir: string): string {
    if (this.isInside(absolute, workspaceDir)) {
      const rel = this.api.relative(this.api.resolve(workspaceDir), absolute);
      return rel === '' ? '.' : rel.split(this.api.sep).join('/');
    }
    return absolute;
  }

  basename(p: string): string {
    return this.api.basename(p);
  }

  /** Path segments of an absolute path, lower-cased on Windows, for pattern matching. */
  segments(absolute: string): string[] {
    const normalized = this.ignoreCase ? absolute.toLowerCase() : absolute;
    return normalized.split(/[\\/]+/).filter((s) => s.length > 0);
  }

  isAbsolute(raw: string): boolean {
    return this.api.isAbsolute(this.expand(stripQuotes(raw.trim())));
  }

  private comparable(p: string): string {
    const resolved = this.api.resolve(p);
    // NTFS is case-insensitive by default, so "C:\Users\A" and "c:\users\a" are the same folder.
    return this.ignoreCase ? resolved.toLowerCase() : resolved;
  }

  /** Expands home shorthands, environment references to home, and Git Bash drive paths. */
  private expand(p: string): string {
    let out = p;
    const homeForms = [/^~(?=$|[\\/])/, /^\$HOME(?=$|[\\/])/, /^\$\{HOME\}(?=$|[\\/])/];
    if (this.flavor === 'win32') {
      homeForms.push(/^%USERPROFILE%(?=$|[\\/])/i, /^\$env:USERPROFILE(?=$|[\\/])/i);
    }
    for (const form of homeForms) {
      if (form.test(out)) {
        out = this.homeDir + out.replace(form, '');
        break;
      }
    }
    if (this.flavor === 'win32') {
      // Long-path prefix: \\?\C:\x is C:\x.
      out = out.replace(/^\\\\\?\\/, '');
      // Git Bash and MSYS write C:\x as /c/x; Claude Code's Bash tool on Windows runs there.
      const drive = /^\/([a-zA-Z])(?=$|\/)/.exec(out);
      if (drive) out = `${(drive[1] ?? '').toUpperCase()}:${out.slice(2) || '\\'}`;
    }
    return out;
  }
}

function stripQuotes(s: string): string {
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === '"' || first === "'") && first === last) return s.slice(1, -1);
  }
  return s;
}
