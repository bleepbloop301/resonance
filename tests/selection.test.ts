import { describe, expect, it, vi } from 'vitest';
import { selectRecommendation } from '../src/agent/selection';
import { NODE_BY_ID } from '../src/maps/musicMap';
import { contextKey } from '../src/agent/policy';
import type { PlanContext, ScoredAction } from '../src/agent/types';
import { DEFAULT_STATE, clearState, loadState, saveState } from '../src/storage/store';

function context(): PlanContext {
  return {
    goal: 'relax',
    belief: { contexts: [], energy: 0.2, uncertainty: 0.2, rationale: '' },
    snapshot: { timestamp: 1, activity: 'still', noiseBand: 'quiet', timeOfDay: 'evening', status: { motion: 'demo', mic: 'demo', location: 'demo', demo: true } },
    memory: { cells: {} }, stateMap: { cells: {} }, seed: 1, planIndex: 0,
  };
}

function candidates(): ScoredAction[] {
  return ['bossa_nova', 'folk', 'bluegrass', 'classic_rock', 'disco'].map((musicId) => {
    const node = NODE_BY_ID[musicId];
    return {
      action: { id: musicId, musicId, genre: node.genre, family: node.family, style: node.style, bpm: 90, key: 'Am', instruments: [], intensity: 0.3, complexity: 0.3, rationale: '', predictedReward: 0.8, mapWeight: 0.5, uncertainty: 0.2 },
      expected: 0.8, exploration: 0, transitionCost: 0, score: 0.8,
    };
  });
}

describe('selection agent', () => {
  it('observes mapping changes on the very next decision', () => {
    const ctx = context();
    expect(selectRecommendation(candidates(), ctx).selected.action.musicId).toBe('bossa_nova');
    ctx.stateMap = { cells: { 'relax|bossa_nova': { n: 8, mean: 0.1 }, 'relax|folk': { n: 8, mean: 0.99 } } };
    const next = selectRecommendation(candidates(), ctx);
    expect(next.selected.action.musicId).toBe('folk');
    expect(next.selection.reason).toContain('0.99 (n=8)');
  });

  it('usually follows liked mappings but deliberately explores outside them', () => {
    const ctx = context();
    ctx.stateMap.cells = { 'relax|bossa_nova': { n: 8, mean: 0.95 }, 'relax|folk': { n: 8, mean: 0.8 } };
    const before = JSON.stringify(ctx.stateMap);
    const modes: string[] = [];
    for (let planIndex = 0; planIndex < 12; planIndex++) {
      const decision = selectRecommendation(candidates(), { ...ctx, planIndex });
      modes.push(decision.selection.mode);
      if (planIndex % 4 === 3) expect(['bossa_nova', 'folk']).not.toContain(decision.selected.action.musicId);
      else expect(decision.selected.action.musicId).toBe('bossa_nova');
    }
    expect(modes.filter((mode) => mode === 'explore')).toHaveLength(3);
    expect(JSON.stringify(ctx.stateMap)).toBe(before);
  });

  it('avoids repeatedly rejected genres during both recommendation modes', () => {
    const ctx = context();
    ctx.stateMap.cells['relax|bossa_nova'] = { n: 4, mean: 0.2 };
    ctx.memory.cells[`${contextKey('relax', ctx.snapshot)}|classic_rock`] = { n: 6, mean: 0.1 };
    for (let planIndex = 0; planIndex < 12; planIndex++) {
      const decision = selectRecommendation(candidates(), { ...ctx, planIndex });
      expect(['bossa_nova', 'classic_rock']).not.toContain(decision.selected.action.musicId);
    }
  });

  it('downweights recent repetitions without permanently banning liked genres', () => {
    const ctx = context();
    const first = selectRecommendation(candidates(), ctx);
    const next = selectRecommendation(candidates(), ctx, [first.selected.action.musicId]);
    expect(next.selected.action.musicId).not.toBe(first.selected.action.musicId);
    expect(selectRecommendation(candidates(), ctx).selected.action.musicId).toBe(first.selected.action.musicId);
  });
});

describe('recording block persistence', () => {
  it('survives a reload, supports old saved sessions, and clears with learned memory', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) });
    try {
      saveState({ ...structuredClone(DEFAULT_STATE), blockedTrackIds: ['song-a', 'song-b'] });
      expect(loadState().blockedTrackIds).toEqual(['song-a', 'song-b']);
      data.set('resonance.v1', JSON.stringify({ version: 1, outcomes: [], bandit: { cells: {} } }));
      expect(loadState().blockedTrackIds).toEqual([]);
      data.set('resonance.v1', JSON.stringify({ ...DEFAULT_STATE, blockedTrackIds: ['song-a', 42, null] }));
      expect(loadState().blockedTrackIds).toEqual(['song-a']);
      clearState();
      expect(loadState().blockedTrackIds).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
