import { EXPLORATION_WEIGHT, PRIOR_WEIGHT, TRANSITION_WEIGHT } from './constants';
import type { Action, BanditState, Goal, PlanContext, ScoredAction, SensorSnapshot } from './types';
import { clamp, round } from './rand';

export function contextKey(goal: Goal, snap: SensorSnapshot): string {
  return `${goal}|${snap.activity}|${snap.noiseBand}`;
}

export function cellKey(context: string, id: string): string {
  return `${context}|${id}`;
}

export function getCell(memory: BanditState, context: string, id: string): { n: number; mean: number } {
  const cell = memory.cells[cellKey(context, id)];
  return cell ? { n: cell.n, mean: cell.mean } : { n: 0, mean: 0.5 };
}

export function totalTrials(memory: BanditState, context: string): number {
  return Object.entries(memory.cells)
    .filter(([k]) => k.startsWith(context + '|'))
    .reduce((a, [, c]) => a + c.n, 0);
}

export function transitionCost(action: Action, current?: { bpm: number; key: string; intensity: number }): number {
  if (!current) return 0;
  return round(
    0.5 * (Math.abs(action.bpm - current.bpm) / 40) +
      0.3 * Math.abs(action.intensity - current.intensity) +
      0.2 * (action.key !== current.key ? 1 : 0),
    3,
  );
}

export function scoreCandidates(actions: Action[], ctx: PlanContext): ScoredAction[] {
  const context = contextKey(ctx.goal, ctx.snapshot);
  const trials = totalTrials(ctx.memory, context);
  return actions.map((action) => {
    const { n, mean } = getCell(ctx.memory, context, action.musicId);
    const expected = (PRIOR_WEIGHT * action.predictedReward + n * mean) / (PRIOR_WEIGHT + n);
    const exploration = EXPLORATION_WEIGHT * Math.sqrt(Math.log(1 + trials) / (1 + n));
    const cost = transitionCost(action, ctx.current);
    const score = clamp(expected + exploration - TRANSITION_WEIGHT * cost, 0, 1);
    return { action, expected: round(expected, 3), exploration: round(exploration, 3), transitionCost: cost, score: round(score, 3) };
  });
}

export function choose(scored: ScoredAction[]): ScoredAction {
  return scored.reduce((best, s) => (s.score > best.score ? s : best), scored[0]);
}

export function recordReward(memory: BanditState, context: string, id: string, reward: number): BanditState {
  const key = cellKey(context, id);
  const prev = memory.cells[key] ?? { n: 0, mean: 0.5 };
  const n = prev.n + 1;
  const mean = prev.mean + (reward - prev.mean) / n;
  return { cells: { ...memory.cells, [key]: { n, mean: round(mean, 4) } } };
}
