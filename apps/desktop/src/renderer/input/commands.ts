import type { DirectorCommand, VillagerId, VillagerPatch, WorldIntentRequest } from '@agent-village/protocol';
import type { ScreenPoint } from './pointer-source.js';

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
  /** Put the carried villager back where it was picked up. */
  'villager.cancelCarry': NoArgs;
  /** Stop the villager's current task in the world (chopping, walking), not its agent. */
  'villager.cancelTask': OnVillager;
  /** Ask the world for something with the user's authority; the result shows as a notice. */
  'world.submit': { readonly request: WorldIntentRequest };
  /** The menu of things to do on a tree, rock, water or open ground under a screen point. */
  'world.showMenu': { readonly at: ScreenPoint };
  /** Open or close the orchestrator panel (the town hall). */
  'director.toggle': NoArgs;
  'director.command': { readonly command: DirectorCommand };
  'credentials.save': { readonly key: string };
  'credentials.clear': NoArgs;
  'camera.zoomIn': { readonly at: ScreenPoint };
  'camera.zoomOut': { readonly at: ScreenPoint };
  'camera.pan': { readonly dx: number; readonly dy: number };
  /** The pan was let go; a brisk one carries on a little and slows down. */
  'camera.panEnd': NoArgs;
  /** Close whatever transient UI is open: the conversation bubble, hover bubbles, menus, pop-ups. */
  'ui.dismiss': NoArgs;
}

export type VillageCommandName = keyof VillageCommands;
