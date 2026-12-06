import { describe, expect, it } from 'vitest';

// Vite (under vitest) inlines matching files at build time, so this guard needs no Node APIs.
declare global {
  interface ImportMeta {
    glob(pattern: string | string[], options: { query: '?raw'; import: 'default'; eager: true }): Record<string, string>;
  }
}

/**
 * This package runs in the app's core and in a browser alike, and its procedural art must be
 * reproducible from a seed. This guards the rules that keep it so, for every non-test source file.
 */
const files = import.meta.glob(['./**/*.ts', '!./**/*.test.ts'], { query: '?raw', import: 'default', eager: true });

const FORBIDDEN: readonly [RegExp, string][] = [
  [/Math\.random\s*\(/, 'Math.random: use a seeded generator'],
  [/Date\.now\s*\(|new Date\s*\(/, 'wall-clock time: take a Clock'],
  [/performance\.now\s*\(/, 'wall-clock time'],
  [/(?<![.\w])set(Timeout|Interval|Immediate)\s*\(/, 'timers'],
  [/from\s+['"]node:|(?<![.\w])require\s*\(\s*['"]/, 'Node imports'],
  [/\b(window|document|localStorage)\./, 'DOM globals'],
  [/process\.env|ANTHROPIC_|CLAUDE_/, 'environment or credentials: keys come from the host'],
  [/export\s+default\b/, 'default exports'],
  [/:\s*any\b|as\s+any\b|<any>/, 'any'],
];

const withoutComments = (code: string): string => code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

describe('source purity', () => {
  it('finds the source files', () => {
    expect(Object.keys(files).length).toBeGreaterThan(20);
  });

  it.each(FORBIDDEN)('no file uses %s', (pattern, why) => {
    const offenders = Object.entries(files)
      .filter(([, code]) => pattern.test(withoutComments(code)))
      .map(([path]) => path);
    expect(offenders, why).toEqual([]);
  });
});
