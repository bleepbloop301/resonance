import type { Activity, Belief, Goal, NoiseBand, SensorSnapshot } from './types';
import { clamp, round } from './rand';

export interface MotionSample {
  t: number;
  mag: number;
}

export function cadenceFromSamples(samples: MotionSample[], now: number): number | undefined {
  const win = samples.filter((s) => now - s.t <= 8);
  if (win.length < 16) return undefined;

  const mean = win.reduce((a, s) => a + s.mag, 0) / win.length;
  const variance = win.reduce((a, s) => a + (s.mag - mean) ** 2, 0) / win.length;
  const sd = Math.sqrt(variance);
  if (sd < 0.05) return undefined;

  const threshold = mean + 0.6 * sd;
  const peaks: number[] = [];
  for (let i = 1; i < win.length - 1; i++) {
    if (win[i].mag <= threshold || win[i].mag < win[i - 1].mag || win[i].mag < win[i + 1].mag) continue;
    const last = peaks[peaks.length - 1];
    if (last === undefined || win[i].t - last >= 0.25) peaks.push(win[i].t);
  }
  if (peaks.length < 4) return undefined;

  const gaps: number[] = [];
  for (let i = 1; i < peaks.length; i++) {
    const gap = peaks[i] - peaks[i - 1];
    if (gap >= 0.25 && gap <= 1.6) gaps.push(gap);
  }
  if (gaps.length < 3) return undefined;
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  const spm = 60 / median;
  return spm >= 40 && spm <= 220 ? round(spm, 1) : undefined;
}

export function activityFrom(motionRms?: number, cadence?: number): Activity {
  if (cadence !== undefined) {
    if (cadence >= 138) return 'run';
    if (cadence >= 50) return 'walk';
    if (cadence > 0) return 'still';
  }
  if (motionRms === undefined) return 'unknown';
  if (motionRms >= 4.2) return 'run';
  if (motionRms >= 0.7) return 'walk';
  return 'still';
}

export function noiseBandFromDb(db?: number): NoiseBand {
  if (db === undefined || !Number.isFinite(db)) return 'quiet';
  if (db < -55) return 'silent';
  if (db < -42) return 'quiet';
  if (db < -30) return 'moderate';
  return 'loud';
}

export function timeOfDayLabel(ts: number): string {
  const h = new Date(ts).getHours();
  if (h < 5) return 'night';
  if (h < 12) return 'morning';
  if (h < 17) return 'afternoon';
  if (h < 21) return 'evening';
  return 'night';
}

function hourEnergy(h: number): number {
  const knots: [number, number][] = [
    [0, -0.55], [3.5, -0.85], [6, -0.5], [8, -0.05], [11, 0.25],
    [17, 0.3], [20, 0.05], [22, -0.3], [24, -0.55],
  ];
  for (let i = 0; i < knots.length - 1; i++) {
    const [h0, e0] = knots[i];
    const [h1, e1] = knots[i + 1];
    if (h >= h0 && h <= h1) return e0 + ((e1 - e0) * (h - h0)) / (h1 - h0);
  }
  return 0;
}

const ACTIVITY_LABEL: Record<Activity, string> = {
  unknown: 'unclear activity',
  still: 'stationary',
  walk: 'walking',
  run: 'running',
};

export function settingDescription(snap: SensorSnapshot): string {
  const activity: Record<Activity, string> = { unknown: 'Activity unclear', still: 'Stationary', walk: 'Walking', run: 'Running' };
  const noise: Record<NoiseBand, string> = { silent: 'almost no background noise', quiet: 'low background noise', moderate: 'moderate background noise', loud: 'loud surroundings' };
  const location = snap.locationLabel?.replace(/^simulated\s+/, '');
  return `${activity[snap.activity]}${location ? ` ${location}` : ''} with ${noise[snap.noiseBand]}.`;
}

export function heuristicBelief(snap: SensorSnapshot, goal: Goal): Belief {
  const contexts: Belief['contexts'] = [];
  if (snap.activity !== 'unknown') {
    contexts.push({ label: ACTIVITY_LABEL[snap.activity], weight: snap.status.motion === 'unavailable' ? 0.45 : 0.85 });
  }
  if (snap.status.mic === 'live' || snap.status.mic === 'demo') {
    contexts.push({ label: `${snap.noiseBand} room`, weight: snap.noiseBand === 'quiet' || snap.noiseBand === 'silent' ? 0.7 : 0.8 });
  }
  contexts.push({ label: `${snap.timeOfDay} (${goal})`, weight: 0.5 });

  const motionPart = snap.cadence !== undefined ? clamp(snap.cadence / 180, 0, 1) * 0.45 : clamp((snap.motionRms ?? 0) / 5, 0, 1) * 0.25;
  const noisePart = snap.noiseBand === 'loud' ? 0.12 : snap.noiseBand === 'moderate' ? 0.06 : 0;
  const hourPart = clamp((hourEnergy(new Date(snap.simulatedTimestamp ?? snap.timestamp).getHours()) + 1) / 2, 0, 1) * 0.25;
  const energy = clamp(0.25 + motionPart + noisePart + hourPart, 0, 1);

  let uncertainty = 0.72;
  if (snap.status.motion === 'live') uncertainty -= 0.16;
  if (snap.status.mic === 'live') uncertainty -= 0.1;
  if (snap.cadence !== undefined) uncertainty -= 0.1;
  if (snap.status.location === 'live') uncertainty -= 0.04;
  if (snap.status.motion === 'unavailable' && snap.status.mic !== 'live') uncertainty += 0.12;
  if (snap.status.demo) uncertainty -= 0.05;

  const parts: string[] = [];
  parts.push(snap.activity === 'unknown' ? 'motion gives no clear activity' : `motion reads ${snap.activity}`);
  if (snap.cadence !== undefined) parts.push(`${Math.round(snap.cadence)} spm`);
  if (snap.status.mic === 'live' || snap.status.mic === 'demo') parts.push(`mic is ${snap.noiseBand}`);
  parts.push(`${snap.timeOfDay}, goal ${goal}`);

  return {
    contexts,
    energy: round(energy, 2),
    uncertainty: round(clamp(uncertainty, 0.05, 0.95), 2),
    rationale: parts.join('; ') + '.',
  };
}
