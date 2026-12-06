export interface CommandDefinition<Args> {
  run(args: Args): void | Promise<void>;
  /** When false the command is ignored, and menus can grey it out. Defaults to always enabled. */
  isEnabled?(args: Args): boolean;
}

/**
 * Every user action is a named command here. Input bindings (per host) only choose which
 * command to run with which arguments; what the command does is defined once.
 *
 * `Commands` maps each command name to its argument type, so a binding cannot pass the wrong
 * arguments to a command.
 */
export class CommandRegistry<Commands extends object> {
  private readonly definitions = new Map<keyof Commands, CommandDefinition<never>>();

  /** @param reportError receives failures from command handlers, so one bad command cannot break input handling. */
  constructor(private readonly reportError: (command: string, error: unknown) => void) {}

  register<Name extends keyof Commands>(name: Name, definition: CommandDefinition<Commands[Name]>): () => void {
    if (this.definitions.has(name)) {
      throw new Error(`Command already registered: ${String(name)}`);
    }
    this.definitions.set(name, definition as CommandDefinition<never>);
    return () => {
      if (this.definitions.get(name) === (definition as CommandDefinition<never>)) {
        this.definitions.delete(name);
      }
    };
  }

  has(name: keyof Commands): boolean {
    return this.definitions.has(name);
  }

  names(): (keyof Commands)[] {
    return [...this.definitions.keys()];
  }

  isEnabled<Name extends keyof Commands>(name: Name, args: Commands[Name]): boolean {
    const definition = this.get(name);
    if (!definition) {
      return false;
    }
    try {
      return definition.isEnabled?.(args) ?? true;
    } catch (error) {
      this.reportError(String(name), error);
      return false;
    }
  }

  /** Runs the command if it exists and is enabled. Returns whether it ran. */
  execute<Name extends keyof Commands>(name: Name, args: Commands[Name]): boolean {
    const definition = this.get(name);
    if (!definition || !this.isEnabled(name, args)) {
      return false;
    }
    try {
      const result = definition.run(args);
      if (result instanceof Promise) {
        result.catch((error: unknown) => this.reportError(String(name), error));
      }
    } catch (error) {
      this.reportError(String(name), error);
    }
    return true;
  }

  private get<Name extends keyof Commands>(name: Name): CommandDefinition<Commands[Name]> | undefined {
    return this.definitions.get(name) as CommandDefinition<Commands[Name]> | undefined;
  }
}
