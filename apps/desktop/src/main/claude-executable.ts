/**
 * Finds the Claude Code executable in a packaged app.
 *
 * The Agent SDK ships Claude Code as a native binary in a per-platform package
 * (`@anthropic-ai/claude-agent-sdk-darwin-arm64`, `-win32-x64`, ...). Whichever one `npm install`
 * put on the build machine is the one that gets packaged. A program cannot be started from inside
 * the app's asar archive, so the packaging configuration keeps those packages unpacked in
 * `app.asar.unpacked`, next to the archive. The SDK would resolve the copy listed inside the
 * archive and fail to start it, so the packaged app passes the unpacked path explicitly.
 */

export interface ExecutableLookup {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  /** Module resolution from the main bundle: `createRequire(import.meta.url).resolve`. */
  readonly resolve: (specifier: string) => string;
  readonly exists: (path: string) => boolean;
}

/** The SDK's platform packages that can hold the binary for this machine, in the order it tries them. */
export function claudeBinarySpecifiers(platform: NodeJS.Platform, arch: string): string[] {
  const base = '@anthropic-ai/claude-agent-sdk';
  const packages = platform === 'linux' ? [`${base}-linux-${arch}`, `${base}-linux-${arch}-musl`] : [`${base}-${platform}-${arch}`];
  const file = platform === 'win32' ? 'claude.exe' : 'claude';
  return packages.map((name) => `${name}/${file}`);
}

/** The same path, but in the unpacked folder beside the archive. Unchanged when not in an archive. */
export function toUnpackedPath(file: string): string {
  return file.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}

/** The unpacked Claude Code binary, or undefined when the package for this machine is missing. */
export function findUnpackedClaudeExecutable(lookup: ExecutableLookup): string | undefined {
  for (const specifier of claudeBinarySpecifiers(lookup.platform, lookup.arch)) {
    let resolved: string;
    try {
      resolved = lookup.resolve(specifier);
    } catch {
      continue;
    }
    const unpacked = toUnpackedPath(resolved);
    if (lookup.exists(unpacked)) {
      return unpacked;
    }
  }
  return undefined;
}
