import type { FeedbackKind, Goal, SensorSnapshot } from './types';
import { clamp, round } from './rand';

export const RATING_REWARD: Record<FeedbackKind, number> = {
  like: 1,
  neutral: 0.5,
  dislike: 0,
  skip: 0.3,
};

export interface RewardInput {
  goal: Goal;
  feedback?: FeedbackKind;
  before: SensorSnapshot;
  after: SensorSnapshot;
  targetCadence?: number;
}

export function computeReward(input: RewardInput): { reward?: number; rated: boolean; note: string } {
  const { goal, feedback, before, after, targetCadence } = input;
  if (!feedback) return { rated: false, note: 'no feedback in window — outcome unevaluated' };

  const rating = RATING_REWARD[feedback];
  const motionReliable =
    (before.status.motion === 'live' || before.status.motion === 'demo') &&
    before.cadence !== undefined &&
    after.cadence !== undefined;

  if (goal === 'energize' && feedback !== 'skip' && motionReliable && targetCadence !== undefined) {
    const oldErr = Math.abs(targetCadence - before.cadence!);
    const newErr = Math.abs(targetCadence - after.cadence!);
    const progress = clamp(0.5 + (oldErr - newErr) / 30, 0, 1);
    const reward = 0.6 * rating + 0.4 * progress;
    return {
      reward: round(reward, 3),
      rated: true,
      note: `rating ${rating.toFixed(2)} + cadence progress ${progress.toFixed(2)} (60/40 blend)`,
    };
  }

  return {
    reward: round(rating, 3),
    rated: true,
    note: feedback === 'skip' ? 'skip read as negative preference' : `one-tap rating → ${rating.toFixed(2)}`,
  };
}
