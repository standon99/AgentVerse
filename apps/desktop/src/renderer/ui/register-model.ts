import type { VillagerActivity, VillagerId, VillagerView } from '@agent-village/protocol';

/** The short state word each row shows, from the villager's activity. */
export const STATE_WORDS: Record<VillagerActivity, string> = {
  working: 'Working',
  'waiting-approval': 'Waiting for you',
  'has-result': 'Has an answer',
  dormant: 'Asleep',
  idle: 'Idle',
};

/** Shown, muted, in place of a title for a villager nobody has talked to. */
export const NO_CONVERSATION = 'No conversation yet';

/** One line of the town register, everything it shows worked out from the villager's view. */
export interface RegisterRow {
  readonly villagerId: VillagerId;
  readonly name: string;
  /** The chat title, or `NO_CONVERSATION`. */
  readonly title: string;
  /** False when there is no title yet: the placeholder is shown muted. */
  readonly hasTitle: boolean;
  /** The user typed this title; it is never replaced automatically. */
  readonly titleManual: boolean;
  readonly state: string;
  /** The villager needs the user, marked as the rest of the app marks it. */
  readonly attention: boolean;
  readonly preset: string;
  /** Why it cannot be removed now, or undefined when it can. The core checks again. */
  readonly removeRefusal: string | undefined;
}

/**
 * The register's rows: everyone who lives in the village, most recently active first. Ties keep a
 * stable order, by name and then id, so rows never swap places while nothing happens.
 */
export function registerRows(villagers: readonly VillagerView[]): RegisterRow[] {
  const alone = villagers.length <= 1;
  return [...villagers]
    .sort((a, b) => activeTime(b) - activeTime(a) || a.profile.name.localeCompare(b.profile.name) || compare(a.profile.id, b.profile.id))
    .map((view) => {
      const { profile, activity } = view;
      const title = profile.chatTitle?.text;
      return {
        villagerId: profile.id,
        name: profile.name,
        title: title ?? NO_CONVERSATION,
        hasTitle: title !== undefined,
        titleManual: profile.chatTitle?.source === 'manual',
        state: STATE_WORDS[activity],
        attention: activity === 'waiting-approval' || activity === 'has-result',
        preset: profile.look?.preset ?? 'villager',
        removeRefusal: removeRefusal(profile.name, activity, alone),
      };
    });
}

/** The question asked in place before a villager is removed. */
export function removeQuestion(name: string): string {
  return `Remove ${name}? ${name}'s conversation is archived, not deleted.`;
}

/** A look the user can choose, as the art manifest names it. */
export interface LookChoice {
  readonly id: string;
  readonly name: string;
}

/** The look menu's entries: every look by name, the villager's current one marked. */
export function lookMenuEntries(looks: readonly LookChoice[], current: string): { readonly id: string; readonly label: string; readonly checked: boolean }[] {
  return looks.map((look) => ({ id: look.id, label: look.name, checked: look.id === current }));
}

function removeRefusal(name: string, activity: VillagerActivity, alone: boolean): string | undefined {
  if (alone) return `${name} is the last villager, and the village needs someone to talk to.`;
  if (activity === 'working' || activity === 'waiting-approval') return `${name} is in the middle of a task. Stop it or let it finish, then try again.`;
  return undefined;
}

function activeTime(view: VillagerView): number {
  const time = Date.parse(view.profile.lastActiveAt);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
