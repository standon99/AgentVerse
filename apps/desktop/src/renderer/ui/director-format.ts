import type { DirectorBrain, DirectorView } from '@agent-village/protocol';

/** How often the director may look at the world, as offered in the panel. Within the director's 10 s to 1 h bounds. */
export const CADENCE_CHOICES: readonly { readonly ms: number; readonly label: string }[] = [
  { ms: 15_000, label: 'Every 15 seconds' },
  { ms: 30_000, label: 'Every 30 seconds' },
  { ms: 60_000, label: 'Every minute' },
  { ms: 120_000, label: 'Every 2 minutes' },
  { ms: 300_000, label: 'Every 5 minutes' },
  { ms: 900_000, label: 'Every 15 minutes' },
  { ms: 3_600_000, label: 'Every hour' },
];

/** The choice nearest a cadence, so a saved value between choices still shows sensibly. */
export function nearestCadence(ms: number): number {
  let best = CADENCE_CHOICES[0]?.ms ?? ms;
  for (const choice of CADENCE_CHOICES) {
    if (Math.abs(choice.ms - ms) < Math.abs(best - ms)) best = choice.ms;
  }
  return best;
}

/** One line on what the director is doing now. */
export function describeDirectorState(view: DirectorView, now: number): string {
  switch (view.state) {
    case 'paused':
      return 'Paused. Villagers follow their own routines.';
    case 'hidden':
      return 'Waiting while the village is hidden.';
    case 'planning':
      return `Planning with ${view.model}…`;
    case 'limited':
      return view.limit ? `${view.limit}. Villagers follow their own routines.` : 'Holding back for now.';
    case 'waiting': {
      if (view.nextCheckAt === null) return `Watching, with ${view.model}.`;
      const seconds = Math.max(0, Math.round((view.nextCheckAt - now) / 1000));
      return seconds <= 1 ? `Looking at the village now (${view.model}).` : `Next look in ${formatDuration(seconds)} (${view.model}).`;
    }
  }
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
  if (usd === null) return 'unknown (a model without a price was used)';
  if (usd === 0) return '$0.00';
  return usd < 0.01 ? `under $0.01 ($${usd.toFixed(4)})` : `$${usd.toFixed(2)}`;
}

export function describeBrain(brain: DirectorBrain): string {
  switch (brain.kind) {
    case 'scripted':
      return 'Scripted planner (free, offline)';
    case 'cloud':
      return `Claude: ${brain.model}`;
    case 'local':
      return `Local: ${brain.model} at ${brain.baseUrl}`;
  }
}
