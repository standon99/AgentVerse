import type { LibraryBridge, LibraryCommandReply, LibraryUpdate, LibraryView } from '@agentverse/protocol';
import { LibraryState } from '../game/library-state.js';
import type { VillageState } from '../game/village-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import { ChatPanel } from '../ui/chat-panel.js';
import { InlineConfirm } from '../ui/inline-confirm.js';
import { LibraryPanel } from '../ui/library-panel.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function sampleView(open: boolean, withFacts: boolean): LibraryView {
  const at = (days: number): string => new Date(Date.now() - days * DAY_MS).toISOString();
  const facts = withFacts
    ? [
        { id: 'g1', text: 'Releases go out on Wednesdays; the freeze starts the Monday before.', authorId: 'pip', authorName: 'Pip', createdAt: at(0) },
        { id: 'g2', text: 'The deploy script is tools/deploy.sh and needs the staging key from the vault, not from a file.', authorId: 'bramble', authorName: 'Bramble', createdAt: at(1) },
        { id: 'g3', text: 'The user likes short commit messages in the present tense.', authorId: 'owner', authorName: 'You', createdAt: at(3) },
      ]
    : [];
  return { open, facts, capacity: 200, sharers: withFacts ? [{ id: 'pip', name: 'Pip' }, { id: 'bramble', name: 'Bramble' }] : [] };
}

/** A library over a fixed view. Commands change nothing. */
class StaticLibrary implements LibraryBridge {
  constructor(private readonly view: LibraryView) {}
  async getLibrary(): Promise<LibraryView> {
    return this.view;
  }
  async libraryCommand(): Promise<LibraryCommandReply> {
    return { view: this.view };
  }
  onLibraryUpdate(_listener: (update: LibraryUpdate) => void): () => void {
    return () => undefined;
  }
}

function libraryState(open: boolean, withFacts: boolean): LibraryState {
  const view = sampleView(open, withFacts);
  const state = new LibraryState(new StaticLibrary(view));
  state.set(view);
  return state;
}

export interface GalleryCell {
  readonly caption: string;
  readonly height: number;
  fill(stage: HTMLElement): void;
}

/** The library panel full, empty and with no library built, and the chat's "Share library facts" switch. */
export function libraryCells(state: VillageState, commands: CommandRegistry<VillageCommands>): GalleryCell[] {
  const [full, empty, closed] = [libraryState(true, true), libraryState(true, false), libraryState(false, true)];
  const panel = (library: LibraryState) => (stage: HTMLElement): void => new LibraryPanel(stage, library, commands, new InlineConfirm(stage)).open();
  return [
    { caption: 'Library: facts newest first, search, add, who shares it', height: 680, fill: panel(full) },
    { caption: 'Library: no facts yet', height: 420, fill: panel(empty) },
    { caption: 'Library: none built yet', height: 520, fill: panel(closed) },
    { caption: 'Chat window: "Share library facts" switch', height: 520, fill: (stage) => new ChatPanel(stage, state, commands, full).open('pip') },
    { caption: 'Chat window: switch with no library built', height: 520, fill: (stage) => new ChatPanel(stage, state, commands, closed).open('moss') },
  ];
}
