import { describe, expect, it, vi } from 'vitest';
import { SensorHub } from '../src/sensors/hub';
import { contextKey, getCell, recordReward, scoreCandidates, transitionCost } from '../src/agent/policy';
import { computeReward } from '../src/agent/reward';
import { activityFrom, cadenceFromSamples, noiseBandFromDb, settingDescription } from '../src/agent/perception';
import { heuristicPlan, planAndScore } from '../src/agent/planner';
import type { Action, Belief, PlanContext, SensorSnapshot } from '../src/agent/types';
import { MUSIC_NODES, NODE_BY_ID, defaultWeight, mapWeight, stateFit, updateStateMusic } from '../src/maps/musicMap';
import { hasRecording, selectTrack } from '../src/audio/library';
import { TRACKS } from '../src/audio/tracks';
import { existsSync } from 'node:fs';


describe('generated recordings', () => {
  it('packages every catalog file locally', () => {
    expect(TRACKS).toHaveLength(155);
    for (const track of TRACKS) expect(existsSync(new URL(`../public${track.url}`, import.meta.url)), track.id).toBe(true);
  });

  it('matches the exact genre and state mood, preferring canonical recordings', () => {
    const request = { musicId: 'bossa_nova', bpm: 90 };
    const first = selectTrack(request, 'relax')!;
    expect(first.musicId).toBe('bossa_nova');
    expect(first.mood).toBe('calm_bright');
    expect(first.source).toBe('library-v1');
    expect(selectTrack(request, 'relax', [first.id])?.id).not.toBe(first.id);
    expect(selectTrack(request, 'focus')?.mood).toBe('calm_dark');
    expect(selectTrack(request, 'energize')?.mood).toBe('up_bright');
  });

  it('uses exact-genre X11 tracks without inventing metadata and leaves absent genres to synth', () => {
    const track = selectTrack({ musicId: 'folk', bpm: 90 }, 'relax')!;
    expect(track.source).toBe('x11');
    expect(track.bpm).toBeNull();
    expect(track.mood).toBeNull();
    expect(selectTrack({ musicId: 'not_a_genre', bpm: 70 }, 'relax')).toBeNull();
  });

  it('uses every recording in a genre before repeating, even after visiting another genre', () => {
    const request = { musicId: 'bossa_nova', bpm: 90 };
    const count = TRACKS.filter((track) => track.musicId === request.musicId).length;
    const history: string[] = [];
    const selected: string[] = [];
    for (let i = 0; i < count; i++) {
      const track = selectTrack(request, 'relax', history)!;
      expect(selected).not.toContain(track.id);
      if (i < 2) expect(track.mood).toBe('calm_bright');
      if (i === 2) expect(track.mood).toBe('calm_dark');
      selected.push(track.id);
      history.push(track.id, selectTrack({ musicId: 'disco', bpm: 110 }, 'energize', history)!.id);
    }
    expect(new Set(selected).size).toBe(count);
    expect(selectTrack(request, 'relax', history)?.id).toBe(selected[0]);
  });

  it('rotates both X11 recordings rather than always choosing the first filename', () => {
    const request = { musicId: 'folk', bpm: 90 };
    const first = selectTrack(request, 'focus')!;
    const second = selectTrack(request, 'focus', [first.id])!;
    expect(second.id).not.toBe(first.id);
    expect(selectTrack(request, 'focus', [first.id, second.id])?.id).toBe(first.id);
  });

  it('offers recorded candidates for every demo state', () => {
    for (const goal of ['focus', 'energize', 'relax', 'explore'] as const) {
      expect(heuristicPlan(ctx({ goal })).every((plan) => hasRecording(plan.musicId))).toBe(true);
    }
  });
});

const snap: SensorSnapshot = {
  timestamp: Date.now(),
  motionRms: 1.6,
  cadence: 112,
  noiseDb: -45,
  activity: 'walk',
  noiseBand: 'quiet',
  timeOfDay: 'evening',
  status: { motion: 'demo', mic: 'demo', location: 'unavailable', demo: true },
};
const belief: Belief = { contexts: [{ label: 'walking', weight: 0.85 }], energy: 0.6, uncertainty: 0.3, rationale: 'test' };

function action(style: Action['style'], bpm: number, key: string, intensity: number, predictedReward: number): Action {
  return { id: `t-${style}`, musicId: style, genre: style, family: 'test', style, bpm, key, intensity, complexity: 0.5, instruments: ['pad'], rationale: '', predictedReward, mapWeight: 0.5, uncertainty: 0.3 };
}

function ctx(over: Partial<PlanContext> = {}): PlanContext {
  return { goal: 'focus', belief, snapshot: snap, memory: { cells: {} }, stateMap: { cells: {} }, seed: 42, planIndex: 1, ...over };
}

describe('contextual bandit', () => {
  it('uses the prior-weighted expected reward and exploration bonus', () => {
    const scored = scoreCandidates([action('lofi', 96, 'Am', 0.4, 0.8)], ctx());
    expect(scored[0].expected).toBeCloseTo(0.8, 2);
    expect(scored[0].exploration).toBe(0);
  });

  it('shrinks expected reward toward a learned mean as n grows', () => {
    const memory = { cells: { [`${contextKey('focus', snap)}|lofi`]: { n: 2, mean: 0.4 } } };
    const scored = scoreCandidates([action('lofi', 96, 'Am', 0.4, 0.8)], ctx({ memory }));
    expect(scored[0].expected).toBeCloseTo((3 * 0.8 + 2 * 0.4) / 5, 3);
    expect(scored[0].exploration).toBeGreaterThan(0);
  });

  it('updates mean and count with the incremental rule', () => {
    const mem = recordReward({ cells: {} }, 'focus|walk|quiet', 'bedroom_pop', 1);
    const cell = getCell(mem, 'focus|walk|quiet', 'bedroom_pop');
    expect(cell).toEqual({ n: 1, mean: 1 });
    const mem2 = recordReward(mem, 'focus|walk|quiet', 'bedroom_pop', 0);
    expect(getCell(mem2, 'focus|walk|quiet', 'bedroom_pop')).toEqual({ n: 2, mean: 0.5 });
  });

  it('charges transition cost for tempo, intensity and key changes', () => {
    expect(transitionCost(action('lofi', 100, 'Am', 0.5, 0.5))).toBe(0);
    expect(transitionCost(action('lofi', 120, 'Dm', 0.8, 0.5), { bpm: 100, key: 'Am', intensity: 0.5 })).toBeCloseTo(0.5 * 0.5 + 0.3 * 0.3 + 0.2, 3);
  });
});

describe('reward', () => {
  it('maps one-tap ratings and treats skip as preference', () => {
    expect(computeReward({ goal: 'focus', feedback: 'like', before: snap, after: snap }).reward).toBe(1);
    expect(computeReward({ goal: 'focus', feedback: 'dislike', before: snap, after: snap }).reward).toBe(0);
    expect(computeReward({ goal: 'focus', feedback: 'skip', before: snap, after: snap }).reward).toBe(0.3);
  });

  it('blends energize rating with cadence progress when both are present', () => {
    const before = { ...snap, cadence: 100 };
    const after = { ...snap, cadence: 115 };
    const out = computeReward({ goal: 'energize', feedback: 'like', before, after, targetCadence: 115 });
    expect(out.reward).toBeCloseTo(1, 3);
    expect(out.note).toContain('60/40');
  });

  it('does not update on an unevaluated window', () => {
    const out = computeReward({ goal: 'energize', before: snap, after: snap, targetCadence: 120 });
    expect(out.reward).toBeUndefined();
    expect(out.rated).toBe(false);
  });
});

describe('sensors', () => {
  it('describes the current setting without inventing a location', () => {
    expect(settingDescription({ ...snap, locationLabel: 'simulated outdoors' })).toBe('Walking outdoors with low background noise.');
    expect(settingDescription({ ...snap, activity: 'still', noiseBand: 'silent' })).toBe('Stationary with almost no background noise.');
    expect(settingDescription({ ...snap, activity: 'run', noiseBand: 'loud', locationLabel: 'simulated indoors' })).toBe('Running indoors with loud surroundings.');
    expect(settingDescription({ ...snap, activity: 'unknown', noiseBand: 'moderate' })).toBe('Activity unclear with moderate background noise.');
  });

  it('randomizes every simulated channel and immediately updates the stream', () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.2);
    const hub = new SensorHub();
    try {
      const before = hub.snapshot();
      random.mockReturnValue(0.8);
      hub.randomize();
      const after = hub.snapshot();
      const channels: (keyof SensorSnapshot)[] = [
        'heartRateBpm', 'motionRms', 'cadence', 'noiseDb', 'noiseRms', 'speedMps',
        'steps', 'distanceM', 'accelX', 'accelY', 'accelZ', 'gyroDps', 'lightLux',
        'pressureHpa', 'temperatureC', 'headingDeg', 'batteryPct', 'simulatedTimestamp',
        'timeOfDay', 'locationLabel',
      ];
      for (const key of channels) {
        expect(after[key], key).toBeDefined();
        expect(after[key], key).not.toEqual(before[key]);
      }
      expect(hub.historySeries().at(-1)).toEqual(after);
      expect(after.status).toEqual({ motion: 'demo', mic: 'demo', location: 'demo', demo: true });
      vi.advanceTimersByTime(400);
      const next = hub.snapshot();
      expect(next.heartRateBpm).toBeGreaterThan(100);
      expect(next.pressureHpa).toBeCloseTo(after.pressureHpa!, 0);
      expect(next.temperatureC).toBeCloseTo(after.temperatureC!, 0);
    } finally {
      hub.stop();
      random.mockRestore();
      vi.useRealTimers();
    }
  });

  it('keeps low-end simulated readings bounded while the stream evolves', () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    const hub = new SensorHub();
    try {
      vi.advanceTimersByTime(8000);
      const reading = hub.snapshot();
      for (const key of ['motionRms', 'speedMps', 'lightLux', 'gyroDps', 'cadence'] as const) {
        expect(reading[key]).toBeGreaterThanOrEqual(0);
      }
      expect(reading.heartRateBpm).toBeGreaterThanOrEqual(45);
      expect(reading.headingDeg).toBeGreaterThanOrEqual(0);
      expect(reading.headingDeg).toBeLessThan(360);
      hub.stop();
      vi.advanceTimersByTime(1000);
      expect(hub.historySeries()).toEqual([]);
    } finally {
      hub.stop();
      random.mockRestore();
      vi.useRealTimers();
    }
  });

  it('estimates cadence from periodic motion peaks', () => {
    const samples = Array.from({ length: 40 }, (_, i) => ({ t: i * 0.1, mag: i % 5 === 0 ? 3 : 0.2 }));
    const spm = cadenceFromSamples(samples, 4);
    expect(spm).toBeGreaterThan(100);
    expect(spm).toBeLessThan(140);
  });

  it('classifies activity and noise bands', () => {
    expect(activityFrom(undefined, undefined)).toBe('unknown');
    expect(activityFrom(1.5, 110)).toBe('walk');
    expect(activityFrom(5, 160)).toBe('run');
    expect(noiseBandFromDb(-60)).toBe('silent');
    expect(noiseBandFromDb(-25)).toBe('loud');
  });
});

describe('planner', () => {
  it('balances map-led picks with discovery instead of cycling through only favorites', () => {
    for (const goal of ['focus', 'energize', 'relax', 'explore'] as const) {
      const context = ctx({ goal, planIndex: 0 });
      let current = planAndScore(context).selected.action;
      let history = [current.musicId];
      let discoveries = 0;
      for (let i = 1; i < 40; i++) {
        const next = planAndScore({ ...context, planIndex: i, current }, current.musicId, history);
        expect(next.scored).toHaveLength(3);
        expect(next.selected.action.musicId).not.toBe(current.musicId);
        expect(hasRecording(next.selected.action.musicId)).toBe(true);
        discoveries += next.selection.mode === 'explore' ? 1 : 0;
        history = [...history.filter((id) => id !== next.selected.action.musicId), next.selected.action.musicId];
        current = next.selected.action;
      }
      expect(history.length).toBeGreaterThanOrEqual(5);
      expect(discoveries).toBe(10);
    }
  });

  it('excludes fully blocked genres but keeps same-genre alternatives eligible', () => {
    const bossa = TRACKS.filter((track) => track.musicId === 'bossa_nova');
    const context = ctx({ goal: 'relax', blockedTrackIds: [bossa[0].id] });
    expect(planAndScore(context).selected.action.musicId).toBe('bossa_nova');
    for (let planIndex = 0; planIndex < 12; planIndex++) {
      const next = planAndScore({ ...context, planIndex, blockedTrackIds: bossa.map((track) => track.id) });
      expect(next.candidates.every((candidate) => candidate.musicId !== 'bossa_nova')).toBe(true);
    }
    const allBlocked = TRACKS.filter((track) => MUSIC_NODES.some((node) => node.id === track.musicId)).map((track) => track.id);
    const fallback = planAndScore({ ...context, blockedTrackIds: allBlocked });
    expect(hasRecording(fallback.selected.action.musicId, allBlocked)).toBe(false);
  });

  it('respects excluded styles when broadening switch candidates', () => {
    const context = ctx({ disallowed: ['electronic'] });
    const current = planAndScore(context).selected.action;
    const next = planAndScore(context, current.musicId, [current.musicId]);
    expect(next.candidates.every((candidate) => candidate.style !== 'electronic')).toBe(true);
    expect(next.selected.action.musicId).not.toBe(current.musicId);
  });

  it('switches away from the current genre without changing learned preferences', () => {
    const stateMap = updateStateMusic({ cells: {} }, 'focus', NODE_BY_ID.bedroom_pop, 1);
    const memory = recordReward({ cells: {} }, contextKey('focus', snap), 'bedroom_pop', 1);
    const context = ctx({ stateMap, memory });
    const before = JSON.stringify({ stateMap, memory });
    const current = planAndScore(context).selected.action;
    const next = planAndScore(context, current.musicId);
    expect(next.selected.action.musicId).not.toBe(current.musicId);
    expect(next.scored).toHaveLength(3);
    expect(JSON.stringify({ stateMap, memory })).toBe(before);
  });

  it('returns three distinct, in-range, tempo-capped candidates', () => {
    const current = { style: 'lofi' as const, bpm: 96, key: 'Am', intensity: 0.4 };
    const plans = heuristicPlan(ctx({ goal: 'energize', current }));
    expect(plans).toHaveLength(3);
    expect(new Set(plans.map((p) => p.musicId)).size).toBe(3);
    for (const p of plans) {
      expect(p.bpm).toBeGreaterThanOrEqual(50);
      expect(p.bpm).toBeLessThanOrEqual(140);
      expect(Math.abs(p.bpm - current.bpm)).toBeLessThanOrEqual(10);
      expect(p.intensity).toBeGreaterThanOrEqual(0.62);
      expect(p.intensity).toBeLessThanOrEqual(0.95);
    }
  });
});

describe('state → music mapping', () => {
  it('starts at the default weight, then blends feedback with a prior of 2', () => {
    const lofi = NODE_BY_ID.bedroom_pop;
    expect(mapWeight({ cells: {} }, 'focus', lofi).weight).toBeCloseTo(defaultWeight(lofi, 'focus'), 3);
    const once = updateStateMusic({ cells: {} }, 'focus', lofi, 0);
    expect(mapWeight(once, 'focus', lofi).weight).toBeCloseTo((2 * defaultWeight(lofi, 'focus') + 0) / 3, 3);
    const twice = updateStateMusic(once, 'focus', lofi, 1);
    const cell = twice.cells['focus|bedroom_pop'];
    expect(cell.n).toBe(2);
    expect(cell.mean).toBeGreaterThan(mapWeight(once, 'focus', lofi).weight);
  });

  it('scores the sensory fit for each state', () => {
    expect(stateFit('relax', { motion: 0.1, noise: 0.15 })).toBeGreaterThan(stateFit('energize', { motion: 0.1, noise: 0.15 }));
    expect(stateFit('energize', { motion: 0.85, noise: 0.6 })).toBeGreaterThan(stateFit('focus', { motion: 0.85, noise: 0.6 }));
  });

  it('plans only genres that belong to the selected state', () => {
    const plans = heuristicPlan(ctx({ goal: 'relax', belief: { ...belief, energy: 0.2 } }));
    for (const p of plans) {
      expect(NODE_BY_ID[p.musicId]).toBeDefined();
      expect(defaultWeight(NODE_BY_ID[p.musicId], 'relax')).toBeGreaterThan(0.05);
      expect(p.mapWeight).toBeGreaterThan(0);
    }
  });
});
