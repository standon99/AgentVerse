import { describe, expect, it } from 'vitest';
import {
  CADENCE_CHOICES,
  CADENCE_NEVER,
  cadenceFromOption,
  cadenceOptionValue,
  describeDirectorState,
  nearestCadence,
  ORCHESTRATOR_OFF_TEXT,
} from './director-format.js';
import type { DirectorView } from '@agentverse/protocol';

function view(partial: Partial<DirectorView>): DirectorView {
  return {
    state: 'paused',
    playing: false,
    model: 'scripted',
    brain: { kind: 'scripted' },
    nextCheckAt: null,
    runningTasks: 0,
    buildingPlacements: 0,
    limit: null,
    cadenceMs: 60_000,
    theme: '',
    instructions: [],
    lastPlan: null,
    lastMessage: null,
    usage: {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0,
      tokensToday: 0,
      pricesChecked: '2026-12-07',
    },
    ...partial,
  };
}

describe('cadence choices', () => {
  it('ends with Never and round-trips the select value', () => {
    expect(CADENCE_CHOICES.at(-1)).toEqual({ ms: null, label: 'Never' });
    expect(cadenceOptionValue(null)).toBe(CADENCE_NEVER);
    expect(cadenceFromOption(CADENCE_NEVER)).toBeNull();
    expect(cadenceFromOption('60000')).toBe(60_000);
    expect(nearestCadence(null)).toBeNull();
    expect(nearestCadence(55_000)).toBe(60_000);
  });

  it('describes the off state with the muted line the panel shows', () => {
    expect(describeDirectorState(view({ state: 'off', cadenceMs: null, playing: true }), 0)).toBe(ORCHESTRATOR_OFF_TEXT);
  });
});

it.each([
  [2, 1, 'Waiting for 2 villagers and 1 building to finish the plan.'],
  [1, 0, 'Waiting for 1 villager to finish the plan.'],
  [0, 2, 'Waiting for 2 buildings to finish the plan.'],
  [0, 0, 'Next look in 1 min (scripted).'],
])('describes waiting with %s tasks and %s placements', (runningTasks, buildingPlacements, expected) => {
  expect(describeDirectorState(view({ state: 'waiting', runningTasks, buildingPlacements, nextCheckAt: 60_000 }), 0)).toBe(expected);
});
