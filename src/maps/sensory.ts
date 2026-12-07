import type { SensorSnapshot } from '../agent/types';
import { clamp } from '../agent/rand';

export interface SensoryPoint {
  motion: number;
  noise: number;
}

export function sensoryPoint(snap: SensorSnapshot | null): SensoryPoint {
  if (!snap) return { motion: 0.35, noise: 0.35 };
  const motionFromCadence = snap.cadence !== undefined ? clamp(snap.cadence / 180, 0, 1) : undefined;
  const motionFromRms = snap.motionRms !== undefined ? clamp(snap.motionRms / 5, 0, 1) : undefined;
  const motion = motionFromCadence ?? motionFromRms ?? 0.35;
  const noise = snap.noiseDb !== undefined ? clamp((snap.noiseDb + 60) / 35, 0, 1) : 0.35;
  return { motion, noise };
}

export const SENSORY_QUADRANTS = [
  { label: 'still · quiet', motion: 0.25, noise: 0.25 },
  { label: 'moving · quiet', motion: 0.75, noise: 0.25 },
  { label: 'still · loud', motion: 0.25, noise: 0.75 },
  { label: 'moving · loud', motion: 0.75, noise: 0.75 },
];
