export type Goal = 'focus' | 'energize' | 'relax' | 'explore';
export type Style = 'ambient' | 'lofi' | 'electronic' | 'acoustic';
export type Activity = 'unknown' | 'still' | 'walk' | 'run';
export type NoiseBand = 'silent' | 'quiet' | 'moderate' | 'loud';

export type SensorStatus = 'live' | 'demo' | 'unavailable' | 'denied';

export interface SensorSnapshot {
  timestamp: number;
  simulatedTimestamp?: number;
  heartRateBpm?: number;
  motionRms?: number;
  cadence?: number;
  noiseRms?: number;
  noiseDb?: number;
  activity: Activity;
  noiseBand: NoiseBand;
  timeOfDay: string;
  locationLabel?: string;
  speedMps?: number;
  steps?: number;
  distanceM?: number;
  accelX?: number;
  accelY?: number;
  accelZ?: number;
  gyroDps?: number;
  lightLux?: number;
  pressureHpa?: number;
  temperatureC?: number;
  headingDeg?: number;
  batteryPct?: number;
  status: {
    motion: SensorStatus;
    mic: SensorStatus;
    location: SensorStatus;
    demo: boolean;
  };
}

export interface ContextLabel {
  label: string;
  weight: number;
}

export interface Belief {
  contexts: ContextLabel[];
  energy: number;
  uncertainty: number;
  rationale: string;
}

export interface Observation {
  timestamp: number;
  motionRms?: number;
  cadence?: number;
  noiseRms?: number;
  timeOfDay: string;
  locationLabel?: string;
  sensorStatus: Record<string, string>;
}

export interface Action {
  id: string;
  musicId: string;
  genre: string;
  family: string;
  style: Style;
  bpm: number;
  key: string;
  instruments: string[];
  intensity: number;
  complexity: number;
  rationale: string;
  predictedReward: number;
  mapWeight: number;
  uncertainty: number;
}

export interface ScoredAction {
  action: Action;
  expected: number;
  exploration: number;
  transitionCost: number;
  score: number;
}

export type FeedbackKind = 'like' | 'neutral' | 'dislike' | 'skip';

export interface Outcome {
  actionId: string;
  musicId?: string;
  trackId?: string;
  context: string;
  goal: Goal;
  before: SensorSnapshot;
  after?: SensorSnapshot;
  feedback?: FeedbackKind;
  reward?: number;
  rated: boolean;
  timestamp: number;
  mode: string;
}

export interface BanditCell {
  n: number;
  mean: number;
}

export interface BanditState {
  cells: Record<string, BanditCell>;
}

export interface MapCell {
  n: number;
  mean: number;
}

export interface StateMusicMap {
  cells: Record<string, MapCell>;
}

export interface TimelineEvent {
  t: number;
  kind: 'observation' | 'decision' | 'action' | 'feedback' | 'reward' | 'policy' | 'mapping' | 'system';
  text: string;
}

export type AgentSpeaker = 'observer' | 'mapper' | 'listener';

export interface AgentMessage {
  t: number;
  from: AgentSpeaker;
  text: string;
  model?: string;
  subject?: string;
  /** A map change the Mapper applied; the listener can take it back. */
  change?: { id: string; goal: Goal; musicId: string; genre: string; before?: MapCell; after: MapCell; fromWeight: number; undone?: boolean };
}

export interface PersistedState {
  version: 1;
  outcomes: Outcome[];
  blockedTrackIds: string[];
  bandit: BanditState;
  map: StateMusicMap;
  preferences: {
    disallowedStyles: Style[];
  };
  sessions: number;
}

export interface PlanContext {
  goal: Goal;
  belief: Belief;
  snapshot: SensorSnapshot;
  current?: {
    style: Style;
    bpm: number;
    key: string;
    intensity: number;
  };
  memory: BanditState;
  stateMap: StateMusicMap;
  seed: number;
  planIndex: number;
  disallowed?: Style[];
  blockedTrackIds?: readonly string[];
}
