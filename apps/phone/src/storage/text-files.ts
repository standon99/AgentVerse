/**
 * The few file operations the app's saved state needs. Paths are relative to the app's data
 * folder, with `/` between segments. On a device they are real files written by a native plugin;
 * tests and a plain browser keep them in memory.
 */
export interface TextFiles {
  /** The file's text, or undefined when there is no such file. */
  read(path: string): Promise<string | undefined>;
  /** Replaces the whole file in one step, so a crash never leaves half of it. Makes its folder. */
  write(path: string, text: string): Promise<void>;
  append(path: string, text: string): Promise<void>;
  /** Copies a file. Fails when the destination exists. */
  copy(from: string, to: string): Promise<void>;
  /** Removes a file; fine when it is already gone. */
  remove(path: string): Promise<void>;
  /** File names directly inside a folder; none when the folder does not exist. */
  list(folder: string): Promise<readonly string[]>;
}

export class MemoryTextFiles implements TextFiles {
  readonly files = new Map<string, string>();

  async read(path: string): Promise<string | undefined> {
    return this.files.get(path);
  }

  async write(path: string, text: string): Promise<void> {
    this.files.set(path, text);
  }

  async append(path: string, text: string): Promise<void> {
    this.files.set(path, (this.files.get(path) ?? '') + text);
  }

  async copy(from: string, to: string): Promise<void> {
    const text = this.files.get(from);
    if (text === undefined) throw new Error(`No such file: ${from}`);
    if (this.files.has(to)) throw new Error(`Already exists: ${to}`);
    this.files.set(to, text);
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path);
  }

  async list(folder: string): Promise<readonly string[]> {
    const prefix = folder === '' ? '' : `${folder}/`;
    return [...this.files.keys()]
      .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
      .map((path) => path.slice(prefix.length));
  }
}
