import { buildStarterVillage, clearVillage, type World } from '@agent-village/sim';

/** Prepares a generated world for the starter preview. */
export function buildStarter(world: World): World {
  return buildStarterVillage(clearVillage(world)).world;
}