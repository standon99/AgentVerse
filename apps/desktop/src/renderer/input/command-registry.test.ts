import { describe, expect, it } from 'vitest';
import { CommandRegistry } from './command-registry.js';

interface TestCommands {
  greet: { name: string };
  noop: Record<string, never>;
}

function registry() {
  const errors: { command: string; error: unknown }[] = [];
  const commands = new CommandRegistry<TestCommands>((command, error) => errors.push({ command, error }));
  return { commands, errors };
}

describe('CommandRegistry', () => {
  it('runs a registered command with its arguments', () => {
    const { commands } = registry();
    const seen: string[] = [];
    commands.register('greet', { run: ({ name }) => void seen.push(name) });
    expect(commands.execute('greet', { name: 'Pip' })).toBe(true);
    expect(seen).toEqual(['Pip']);
  });

  it('returns false for an unregistered command', () => {
    const { commands } = registry();
    expect(commands.execute('noop', {})).toBe(false);
    expect(commands.isEnabled('noop', {})).toBe(false);
  });

  it('refuses duplicate registration', () => {
    const { commands } = registry();
    commands.register('noop', { run: () => {} });
    expect(() => commands.register('noop', { run: () => {} })).toThrow(/already registered/);
  });

  it('does not run a disabled command', () => {
    const { commands } = registry();
    let ran = false;
    commands.register('greet', { run: () => void (ran = true), isEnabled: ({ name }) => name !== 'nobody' });
    expect(commands.isEnabled('greet', { name: 'nobody' })).toBe(false);
    expect(commands.execute('greet', { name: 'nobody' })).toBe(false);
    expect(ran).toBe(false);
    expect(commands.execute('greet', { name: 'Pip' })).toBe(true);
    expect(ran).toBe(true);
  });

  it('unregisters with the returned function', () => {
    const { commands } = registry();
    const unregister = commands.register('noop', { run: () => {} });
    expect(commands.names()).toEqual(['noop']);
    unregister();
    expect(commands.has('noop')).toBe(false);
  });

  it('reports synchronous handler errors instead of throwing', () => {
    const { commands, errors } = registry();
    commands.register('noop', {
      run: () => {
        throw new Error('bad');
      },
    });
    expect(() => commands.execute('noop', {})).not.toThrow();
    expect(errors.map((e) => e.command)).toEqual(['noop']);
  });

  it('reports rejected async handlers', async () => {
    const { commands, errors } = registry();
    commands.register('noop', { run: async () => Promise.reject(new Error('later')) });
    commands.execute('noop', {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(errors).toHaveLength(1);
    expect((errors[0]?.error as Error).message).toBe('later');
  });

  it('treats a throwing isEnabled as disabled', () => {
    const { commands, errors } = registry();
    commands.register('noop', {
      run: () => {},
      isEnabled: () => {
        throw new Error('oops');
      },
    });
    expect(commands.execute('noop', {})).toBe(false);
    expect(errors).toHaveLength(1);
  });
});
