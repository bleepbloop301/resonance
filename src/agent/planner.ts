import { GOAL_BPM, GOAL_INTENSITY, KEYS } from './constants';
import type { Action, Goal, PlanContext, ScoredAction } from './types';
import { clamp, mulberry32, pick, round } from './rand';
import { contextKey, getCell, scoreCandidates, transitionCost } from './policy';
import { MUSIC_NODES, defaultWeight, mapWeight, stateFit, type MusicNode } from '../maps/musicMap';
import { sensoryPoint } from '../maps/sensory';
import { hasRecording } from '../audio/library';
import { selectRecommendation, type SelectionReport } from './selection';

const IDEAL_INTENSITY: Record<Goal, number> = { focus: 0.42, energize: 0.82, relax: 0.27, explore: 0.55 };
const IDEAL_BPM: Record<Goal, number> = { focus: 96, energize: 126, relax: 72, explore: 108 };
const BPM_OFFSET: Record<MusicNode['style'], number> = { ambient: -8, lofi: -4, acoustic: 0, electronic: 7 };
const STYLE_COMPLEXITY: Record<MusicNode['style'], number> = { ambient: 0.28, lofi: 0.48, acoustic: 0.4, electronic: 0.72 };

export function estimate(action: Action, ctx: PlanContext): { reward: number; uncertainty: number } {
  const point = sensoryPoint(ctx.snapshot);
  const idealI = clamp(IDEAL_INTENSITY[ctx.goal] + (point.motion - 0.5) * 0.12, 0.05, 0.95);
  const idealBpm = IDEAL_BPM[ctx.goal] + (point.motion - 0.5) * 12;
  const fitI = 1 - Math.abs(action.intensity - idealI) / 0.6;
  const fitBpm = 1 - Math.abs(action.bpm - idealBpm) / 70;
  const fitState = stateFit(ctx.goal, point);

  const cell = getCell(ctx.memory, contextKey(ctx.goal, ctx.snapshot), action.musicId);
  const novelty = 1 / (1 + cell.n * 0.6);
  const cost = transitionCost(action, ctx.current);

  const raw = 0.2 + 0.4 * clamp(fitI, 0, 1) + 0.18 * clamp(fitBpm, 0, 1) + 0.1 * novelty + 0.12 * fitState - 0.12 * cost;
  const uncertainty = clamp(0.42 - 0.3 * (cell.n / (cell.n + 6)) + 0.18 * (1 - clamp(fitI, 0, 1)) + (ctx.snapshot.status.demo ? 0.03 : 0), 0.05, 0.8);
  return { reward: round(clamp(raw, 0.05, 0.95), 3), uncertainty: round(uncertainty, 2) };
}

function rationaleFor(ctx: PlanContext, node: MusicNode, action: Action): string {
  const point = sensoryPoint(ctx.snapshot);
  const bits = [`${ctx.goal} → ${node.genre} mapping ${mapWeight(ctx.stateMap, ctx.goal, node).weight.toFixed(2)}`];
  bits.push(point.motion > 0.5 ? 'sensory point is moving' : 'sensory point is still');
  if (ctx.snapshot.noiseBand === 'loud') bits.push('masking a loud room');
  if (action.bpm > IDEAL_BPM[ctx.goal] + 4) bits.push('tempo nudged up toward the sensory energy');
  if (action.bpm < IDEAL_BPM[ctx.goal] - 4) bits.push('tempo held down for control');
  return bits.join('; ');
}

function makeAction(ctx: PlanContext, node: MusicNode, rand: () => number): Action {
  const [bpmLo, bpmHi] = GOAL_BPM[ctx.goal];
  const [intLo, intHi] = GOAL_INTENSITY[ctx.goal];
  const point = sensoryPoint(ctx.snapshot);

  let bpm = IDEAL_BPM[ctx.goal] + (point.motion - 0.5) * 12 + BPM_OFFSET[node.style] + (rand() - 0.5) * 4;
  bpm = clamp(bpm, bpmLo, bpmHi);
  if (ctx.current) bpm = clamp(bpm, ctx.current.bpm - 10, ctx.current.bpm + 10);
  bpm = Math.round(clamp(bpm, 50, 180));

  let intensity = IDEAL_INTENSITY[ctx.goal] + (point.motion - 0.5) * 0.15 + (point.noise - 0.5) * 0.06 + (rand() - 0.5) * 0.06;
  intensity = round(clamp(intensity, intLo, intHi), 2);

  const keepKey = ctx.current && (ctx.goal === 'explore' ? rand() > 0.35 : rand() > 0.2);
  const key = keepKey && ctx.current ? ctx.current.key : pick(rand, KEYS);

  const weight = mapWeight(ctx.stateMap, ctx.goal, node);
  const action: Action = {
    id: `p${ctx.planIndex}-${node.id}`,
    musicId: node.id,
    genre: node.genre,
    family: node.family,
    style: node.style,
    bpm,
    key,
    instruments: [],
    intensity,
    complexity: round(clamp(STYLE_COMPLEXITY[node.style] + (rand() - 0.5) * 0.12, 0.1, 0.95), 2),
    rationale: '',
    predictedReward: 0,
    mapWeight: round(weight.weight, 3),
    uncertainty: 0.5,
  };
  const est = estimate(action, ctx);
  action.predictedReward = round(clamp(0.7 * est.reward + 0.3 * weight.weight, 0.05, 0.95), 3);
  action.uncertainty = est.uncertainty;
  action.rationale = rationaleFor(ctx, node, action);
  action.instruments = [...instrumentsFor(node.style)];
  return action;
}

function instrumentsFor(style: MusicNode['style']): string[] {
  const map: Record<MusicNode['style'], string[]> = {
    ambient: ['pad', 'bass', 'lead', 'noise'],
    lofi: ['pad', 'bass', 'lead', 'kick', 'snare', 'hat', 'noise'],
    electronic: ['pad', 'bass', 'lead', 'arp', 'kick', 'snare', 'hat'],
    acoustic: ['pad', 'bass', 'lead', 'hat'],
  };
  return map[style];
}

export function heuristicPlan(ctx: PlanContext): Action[] {
  return planAndScore(ctx).candidates;
}

export function planAndScore(ctx: PlanContext, switchFrom?: string, recentMusicIds: readonly string[] = []): {
  candidates: Action[];
  scored: ScoredAction[];
  selected: ScoredAction;
  selection: SelectionReport;
} {
  const rand = mulberry32(ctx.seed + ctx.planIndex * 7919);
  const allowed = MUSIC_NODES.filter((node) => node.id !== switchFrom && !ctx.disallowed?.includes(node.style));
  const recorded = allowed.filter((node) => hasRecording(node.id, ctx.blockedTrackIds));
  // Every map genre has recordings; if the listener has blocked all of them, fall back to the
  // state's genres and let the audio engine use its synth.
  const available = recorded.length ? recorded : allowed.filter((node) =>
    defaultWeight(node, ctx.goal) > 0.05 || mapWeight(ctx.stateMap, ctx.goal, node).learned);
  const actions = available.map((node) => makeAction(ctx, node, rand));
  const decision = selectRecommendation(scoreCandidates(actions, ctx), ctx, recentMusicIds);
  return { candidates: decision.candidates.map((candidate) => candidate.action), scored: decision.candidates, selected: decision.selected, selection: decision.selection };
}
