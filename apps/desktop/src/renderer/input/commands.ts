import type { KeyProvider } from '@agentverse/protocol';
import type { DirectorCommand, LibraryCommand, PlacementMode, TimeOfDayChoice, VillagerId, VillagerPatch, WorldIntentRequest } from '@agentverse/protocol';
import type { EditorTool } from '../editor/editor-controller.js';
import type { ShareDirection } from '../ui/share-choices.js';
import type { ScreenPoint } from './pointer-source.js';

import type { MapCommand, MapsReply } from '@agentverse/protocol';

interface OnVillager {
  readonly villagerId: VillagerId;
}

type NoArgs = Record<string, never>;

/**
 * Every user action in the village, by name, with its arguments. Hosts bind their own inputs
 * to these: the standalone window uses left-click, right-click and the wheel; wallpaper mode
 * will use left-click menus and on-screen buttons for the same commands.
 */
export interface VillageCommands {
  /** The main action on a villager: prompt it, wake it, or look at what it wants. */
  'villager.primary': OnVillager;
  /** Look at a villager without committing to anything (hover in a window). */
  'villager.inspect': OnVillager;
  /** Open the conversation bubble over the villager: recent messages and a prompt field. */
  'villager.converse': OnVillager;
  'villager.send': OnVillager & { readonly text: string };
  'villager.update': OnVillager & { readonly patch: VillagerPatch };
  'villager.showWakePrompt': OnVillager;
  'villager.wake': OnVillager;
  'villager.allow': OnVillager;
  'villager.deny': OnVillager;
  'villager.interrupt': OnVillager;
  /** Open the full chat window on the right. */
  'villager.openChat': OnVillager;
  'villager.openSettings': OnVillager;
  'villager.showMenu': OnVillager & { readonly at: ScreenPoint };
  /** Pick a villager up to move it; it follows `villager.carry` until `villager.drop` or `villager.cancelCarry`. */
  'villager.pickUp': OnVillager & { readonly at: ScreenPoint };
  'villager.carry': { readonly at: ScreenPoint };
  'villager.drop': { readonly at: ScreenPoint };
  /** Pick an animal up to move it; it follows `villager.carry` and ends as a villager's carry does. */
  'animal.pickUp': { readonly animalId: string; readonly at: ScreenPoint };
  /** The menu on an animal: tend it. */
  'animal.showMenu': { readonly animalId: string; readonly at: ScreenPoint };
  /** Share context between two villagers in the chosen direction; a refusal shows as a notice. */
  'villager.shareContext': { readonly carriedId: VillagerId; readonly targetId: VillagerId; readonly direction: ShareDirection };
  /** Throw away the shared context a villager is holding for its next prompt. */
  'villager.discardContext': OnVillager;
  /** Put the carried villager back where it was picked up. */
  'villager.cancelCarry': NoArgs;
  /** Stop the villager's current task in the world (chopping, walking), not its agent. */
  'villager.cancelTask': OnVillager;
  'world.setTimeOfDay': { readonly choice: TimeOfDayChoice };
  /** Sends a confirmed map settings command and reports the reply. */
  'maps.command': { readonly command: MapCommand; readonly reply: (result: MapsReply) => void };
  /** Ask the world for something with the user's authority; the result shows as a notice. */
  'world.submit': { readonly request: WorldIntentRequest };
  /** The menu of things to do on a tree, rock, water or open ground under a screen point. */
  'world.showMenu': { readonly at: ScreenPoint };
  /** Someone new moves into the village (the town register's "New villager"). */
  'villager.add': NoArgs;
  /** The villager leaves; its conversation is archived. Ask the user first. */
  'villager.remove': OnVillager;
  /** Open or close the orchestrator panel (the town hall). */
  'director.toggle': NoArgs;
  'director.command': { readonly command: DirectorCommand };
  /** Open or close the library panel (a click on the library building). */
  'library.toggle': NoArgs;
  /** Add, remove or clear facts from the library panel; a refused add shows in the panel. */
  'library.command': { readonly command: LibraryCommand };
  'credentials.save': { readonly provider: KeyProvider; readonly key: string };
  'credentials.clear': { readonly provider: KeyProvider };
  'townHall.settings': NoArgs;
  /** Multiply the zoom by a factor around a screen point (a wheel notch or a pinch). */
  'camera.zoom': {
    readonly at: ScreenPoint;
    readonly factor: number;
    /** Fingers on the screen: the map follows them at once, with no easing. */
    readonly direct?: boolean;
  };
  /** Step to the next or previous whole zoom level around the middle of the view (the + and - keys). */
  'camera.zoomStep': { readonly direction: 'in' | 'out' };
  /** Back to the starting zoom (the 0 key). */
  'camera.zoomReset': NoArgs;
  /** Turn village sounds on or off (the M key and the speaker button). */
  'audio.toggle': NoArgs;
  'camera.pan': { readonly dx: number; readonly dy: number };
  /** The pan was let go; a brisk one carries on a little and slows down. */
  'camera.panEnd': NoArgs;
  /** Close whatever transient UI is open: the conversation bubble, hover bubbles, menus, pop-ups. */
  'ui.dismiss': NoArgs;
  /** Open or close the map editor pane. */
  'editor.toggle': NoArgs;
  'editor.setTool': { readonly tool: EditorTool };
  /** Choose a palette entry; the Place tool turns on. */
  'editor.chooseEntry': { readonly placeableId: string };
  /** Put the chosen thing away (right-click, Escape). Only enabled when there is something to put away. */
  'editor.escape': NoArgs;
  /** Put the chosen thing away on purpose, with the right button. */
  'editor.dropEntry': NoArgs;
  /** How the chosen thing is placed, for those that can be a line or a ring. */
  'editor.setShape': { readonly mode: PlacementMode };
  /** A click with the editor open: places a single thing, or erases what is under the pointer. */
  'editor.click': { readonly at: ScreenPoint };
  /** Press, drag and release to draw a run or area. */
  'editor.drawStart': { readonly at: ScreenPoint };
  'editor.drawMove': { readonly at: ScreenPoint };
  'editor.drawEnd': { readonly at: ScreenPoint };
  'editor.cancelDraw': NoArgs;
  /** Lift the feature under the press, carry it with the pointer and put it down on release. */
  'editor.grab': { readonly at: ScreenPoint };
  'editor.grabMove': { readonly at: ScreenPoint };
  'editor.grabDrop': { readonly at: ScreenPoint };
  'editor.cancelGrab': NoArgs;
  /** Answer the small question before removing a building: remove it (or, `whole`, its whole build). */
  'editor.confirmErase': { readonly whole: boolean };
  'editor.cancelErase': NoArgs;
  'editor.undo': NoArgs;
  /** Finish every open construction site at once (Creative only). */
  'editor.finishNow': NoArgs;
}

export type VillageCommandName = keyof VillageCommands;
