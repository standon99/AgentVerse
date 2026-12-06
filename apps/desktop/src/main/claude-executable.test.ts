import { describe, expect, it } from 'vitest';
import { claudeBinarySpecifiers, findUnpackedClaudeExecutable, toUnpackedPath } from './claude-executable.js';

describe('claudeBinarySpecifiers', () => {
  it('names the platform package and the binary for each system', () => {
    expect(claudeBinarySpecifiers('darwin', 'arm64')).toEqual(['@anthropic-ai/claude-agent-sdk-darwin-arm64/claude']);
    expect(claudeBinarySpecifiers('win32', 'x64')).toEqual(['@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe']);
    expect(claudeBinarySpecifiers('linux', 'x64')).toEqual([
      '@anthropic-ai/claude-agent-sdk-linux-x64/claude',
      '@anthropic-ai/claude-agent-sdk-linux-x64-musl/claude',
    ]);
  });
});

describe('toUnpackedPath', () => {
  it('moves a path inside the archive to the unpacked folder beside it', () => {
    expect(toUnpackedPath('C:\\Apps\\Agent Village\\resources\\app.asar\\node_modules\\x\\claude.exe')).toBe(
      'C:\\Apps\\Agent Village\\resources\\app.asar.unpacked\\node_modules\\x\\claude.exe',
    );
    expect(toUnpackedPath('/Applications/Agent Village.app/Contents/Resources/app.asar/node_modules/x/claude')).toBe(
      '/Applications/Agent Village.app/Contents/Resources/app.asar.unpacked/node_modules/x/claude',
    );
  });

  it('leaves other paths alone', () => {
    expect(toUnpackedPath('/repo/node_modules/x/claude')).toBe('/repo/node_modules/x/claude');
    expect(toUnpackedPath('/repo/app.asar.unpacked/x/claude')).toBe('/repo/app.asar.unpacked/x/claude');
  });
});

describe('findUnpackedClaudeExecutable', () => {
  const root = '/Applications/Agent Village.app/Contents/Resources';

  it('returns the unpacked binary for this machine', () => {
    const found = findUnpackedClaudeExecutable({
      platform: 'darwin',
      arch: 'arm64',
      resolve: (s) => `${root}/app.asar/node_modules/${s}`,
      exists: (p) => p === `${root}/app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude`,
    });
    expect(found).toBe(`${root}/app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude`);
  });

  it('falls back to the musl package on Linux', () => {
    const found = findUnpackedClaudeExecutable({
      platform: 'linux',
      arch: 'x64',
      resolve: (s) => {
        if (!s.includes('musl')) throw new Error('not installed');
        return `/opt/village/resources/app.asar/node_modules/${s}`;
      },
      exists: () => true,
    });
    expect(found).toBe('/opt/village/resources/app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64-musl/claude');
  });

  it('returns undefined when the package was not installed or not unpacked', () => {
    expect(
      findUnpackedClaudeExecutable({
        platform: 'darwin',
        arch: 'x64',
        resolve: () => {
          throw new Error('Cannot find module');
        },
        exists: () => true,
      }),
    ).toBeUndefined();
    expect(
      findUnpackedClaudeExecutable({ platform: 'darwin', arch: 'arm64', resolve: (s) => `${root}/app.asar/node_modules/${s}`, exists: () => false }),
    ).toBeUndefined();
  });
});
