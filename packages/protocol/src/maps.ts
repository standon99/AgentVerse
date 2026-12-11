/** The details shown for one saved map. */
export interface SavedMapInfo {
  readonly id: string;
  readonly name: string;
  readonly savedAt: number;
  readonly width: number;
  readonly height: number;
  readonly seed: string;
  readonly buildings: number;
}

/** The details shown for one map that ships with the app. */
export interface BaseMapInfo extends Omit<SavedMapInfo, 'savedAt'> {
  readonly description: string;
}

/** The current map, base maps and the owner's saved maps. */
export interface MapsView {
  readonly current: { readonly name?: string; readonly width: number; readonly height: number; readonly seed: string };
  readonly base: readonly BaseMapInfo[];
  readonly saved: readonly SavedMapInfo[];
}

/** An operation requested from the map settings. */
export type MapCommand =
  | { readonly type: 'save'; readonly name: string; readonly replace?: boolean }
  | { readonly type: 'load-base'; readonly id: string }
  | { readonly type: 'load' | 'delete' | 'export'; readonly id: string }
  | { readonly type: 'rename'; readonly id: string; readonly name: string }
  | { readonly type: 'generate'; readonly seed?: string }
  | { readonly type: 'import' | 'wipe' };

/** A map operation's result, with the updated list on success. */
export type MapsReply =
  | { readonly ok: true; readonly view: MapsView; readonly summary?: string }
  | { readonly ok: false; readonly reason: string };

/** Requests made by the map settings section. */
export interface MapsBridge {
  getMaps(): Promise<MapsReply>;
  mapCommand(command: MapCommand): Promise<MapsReply>;
}
