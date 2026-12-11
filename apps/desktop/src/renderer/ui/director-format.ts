import type { DirectorBrain, DirectorView } from '@agentverse/protocol';

/** Select value for the off pace. A number would be clamped into the 10 s to 1 h bounds. */
export const CADENCE_NEVER = 'never';

/** Shown under the disabled Play button while the orchestrator is off. */
export const ORCHESTRATOR_OFF_TEXT = 'The orchestrator is off. Choose a pace for checking the village to turn it on.';

/** How often the director may look at the world, as offered in the panel. Never is off. */
export const CADENCE_CHOICES: readonly { readonly ms: number | null; readonly label: string }[] = [
  { ms: 15_000, label: 'Every 15 seconds' },
  { ms: 30_000, label: 'Every 30 seconds' },
  { ms: 60_000, label: 'Every minute' },
  { ms: 120_000, label: 'Every 2 minutes' },
  { ms: 300_000, label: 'Every 5 minutes' },
  { ms: 900_000, label: 'Every 15 minutes' },
  { ms: 3_600_000, label: 'Every hour' },
  { ms: null, label: 'Never' },
];

/** The option value for a cadence. Null is the Never choice, not the string "null". */
export function cadenceOptionValue(ms: number | null): string {
  return ms === null ? CADENCE_NEVER : String(ms);
}

/** The cadence a select value names. Anything else is left for the caller to ignore. */
export function cadenceFromOption(value: string): number | null | undefined {
  if (value === CADENCE_NEVER) return null;
  const ms = Number(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** The choice nearest a cadence, so a saved value between choices still shows sensibly. Null stays Never. */
export function nearestCadence(ms: number | null): number | null {
  if (ms === null) return null;
  let best = CADENCE_CHOICES.find((choice) => choice.ms !== null)?.ms ?? ms;
  for (const choice of CADENCE_CHOICES) {
    if (choice.ms === null) continue;
    if (Math.abs(choice.ms - ms) < Math.abs(best - ms)) best = choice.ms;
  }
  return best;
}

/** One line on what the director is doing now. */
export function describeDirectorState(view: DirectorView, now: number): string {
  switch (view.state) {
    case 'off':
      return ORCHESTRATOR_OFF_TEXT;
    case 'paused':
      return 'Paused. Villagers follow their own routines.';
    case 'hidden':
      return 'Waiting while the village is hidden.';
    case 'planning':
      return `Planning with ${view.model}…`;
    case 'limited':
      return view.limit ? `${view.limit}. Villagers follow their own routines.` : 'Holding back for now.';
    case 'waiting': {
      const work = [
        describeWork(view.runningTasks, 'villager'),
        describeWork(view.buildingPlacements, 'building'),
      ].filter(Boolean).join(' and ');
      if (work) return `Waiting for ${work} to finish the plan.`;

      if (view.nextCheckAt === null) return `Watching, with ${view.model}.`;
      const seconds = Math.max(0, Math.round((view.nextCheckAt - now) / 1000));
      return seconds <= 1 ? `Looking at the village now (${view.model}).` : `Next look in ${formatDuration(seconds)} (${view.model}).`;
    }
  }
}

function describeWork(count: number, noun: string): string {
  return count > 0 ? `${count} ${noun}${count === 1 ? '' : 's'}` : '';
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
}

/** "chop tree ×3, plant sapling ×1", or an empty string before any progress. */
export function describeProgress(progress: Readonly<Record<string, number>>): string {
  return Object.entries(progress)
    .filter(([, count]) => count > 0)
    .map(([action, count]) => `${action.replace(/_/g, ' ')} ×${count}`)
    .join(', ');
}

export function formatTokens(count: number): string {
  return count.toLocaleString('en');
}

export function formatCost(usd: number | null): string {
  if (usd === null) return 'Price unknown';
  if (usd === 0) return '$0.00';
  return usd < 0.01 ? `under $0.01 ($${usd.toFixed(4)})` : `$${usd.toFixed(2)}`;
}

export function describeBrain(brain: DirectorBrain): string {
  switch (brain.kind) {
    case 'scripted':
      return 'Scripted planner (free, offline)';
    case 'cloud':
      return `Claude: ${brain.model}`;
    case 'openai':
      return `GPT (${brain.model})`;
    case 'local':
      return `Local: ${brain.model} at ${brain.baseUrl}`;
  }
}
