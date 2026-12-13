import { registerPlugin } from '@capacitor/core';
import type { TextFiles } from './text-files.js';

/** The calls of ios/App/App/VillageFilesPlugin.swift. Capacitor passes and returns objects only. */
interface VillageFilesPlugin {
  read(options: { path: string }): Promise<{ text?: string }>;
  write(options: { path: string; text: string }): Promise<void>;
  append(options: { path: string; text: string }): Promise<void>;
  copy(options: { from: string; to: string }): Promise<void>;
  remove(options: { path: string }): Promise<void>;
  list(options: { folder: string }): Promise<{ names: string[] }>;
}

/** Files in the app's Application Support folder, through the app's own native plugin. */
export function nativeTextFiles(): TextFiles {
  const plugin = registerPlugin<VillageFilesPlugin>('VillageFiles');
  return {
    read: async (path) => (await plugin.read({ path })).text,
    write: (path, text) => plugin.write({ path, text }),
    append: (path, text) => plugin.append({ path, text }),
    copy: (from, to) => plugin.copy({ from, to }),
    remove: (path) => plugin.remove({ path }),
    list: async (folder) => (await plugin.list({ folder })).names,
  };
}
