/** Which way context goes: from the villager that was carried to the one it was dropped on, back, or both. */
export type ShareDirection = 'carried-tells-target' | 'target-tells-carried' | 'both';

/** What the choice bubble needs to know about each of the two villagers. */
export interface ShareParty {
  readonly name: string;
  /** Whether it has said anything yet: a villager with no conversation has nothing to tell. */
  readonly hasConversation: boolean;
}

/** One button of the choice bubble. A disabled one says why in `reason`, shown as its title. */
export interface ShareChoice {
  readonly direction: ShareDirection;
  readonly label: string;
  readonly enabled: boolean;
  readonly reason?: string;
}

/** The three buttons of the "Share context" bubble, in order, with those that cannot work disabled. */
export function shareChoices(carried: ShareParty, target: ShareParty): ShareChoice[] {
  const cannotTell = (teller: ShareParty): string => `${teller.name} has no conversation yet.`;
  const direction = (id: ShareDirection, label: string, teller: ShareParty): ShareChoice =>
    teller.hasConversation ? { direction: id, label, enabled: true } : { direction: id, label, enabled: false, reason: cannotTell(teller) };
  // Both ways needs both to have something to tell; the reason names the first that has not.
  const silent = [carried, target].find((party) => !party.hasConversation);
  return [
    direction('carried-tells-target', `${carried.name} tells ${target.name}`, carried),
    direction('target-tells-carried', `${target.name} tells ${carried.name}`, target),
    silent ? { direction: 'both', label: 'Both ways', enabled: false, reason: cannotTell(silent) } : { direction: 'both', label: 'Both ways', enabled: true },
  ];
}
