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
