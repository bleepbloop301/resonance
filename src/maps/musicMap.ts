import type { Goal, MapCell, StateMusicMap, Style } from '../agent/types';
import { clamp } from '../agent/rand';
import type { SensoryPoint } from './sensory';

export interface MusicNode {
  id: string;
  genre: string;
  family: string;
  style: Style;
  states: Partial<Record<Goal, number>>;
}

// Every genre here has generated recordings in public/audio (see src/audio/tracks.ts).
export const MUSIC_NODES: MusicNode[] = [
  { id: 'vocal_jazz_standards', genre: 'vocal jazz', family: 'jazz & blues', style: 'acoustic', states: { relax: 0.8, focus: 0.7 } },
  { id: 'bedroom_pop', genre: 'bedroom pop', family: 'pop', style: 'lofi', states: { focus: 0.75, relax: 0.6 } },
  { id: 'bossa_nova', genre: 'bossa nova', family: 'latin', style: 'acoustic', states: { relax: 0.9, focus: 0.55 } },
  { id: 'quiet_storm', genre: 'quiet storm', family: 'soul & r&b', style: 'lofi', states: { relax: 0.9, focus: 0.5 } },
  { id: 'alt_hiphop', genre: 'alt hip-hop', family: 'hip-hop', style: 'lofi', states: { focus: 0.65, explore: 0.55 } },
  { id: 'folk', genre: 'folk', family: 'folk & country', style: 'acoustic', states: { relax: 0.7, focus: 0.6 } },
  { id: 'celtic', genre: 'celtic', family: 'folk & country', style: 'acoustic', states: { focus: 0.55, relax: 0.55, explore: 0.6 } },
  { id: 'americana', genre: 'americana', family: 'folk & country', style: 'acoustic', states: { relax: 0.65, focus: 0.5 } },
  { id: 'delta_blues', genre: 'delta blues', family: 'jazz & blues', style: 'acoustic', states: { focus: 0.55, relax: 0.55, explore: 0.5 } },
  { id: 'synthpop', genre: 'synthpop', family: 'electronic', style: 'electronic', states: { energize: 0.65, focus: 0.55, explore: 0.4 } },
  { id: 'chanson', genre: 'chanson', family: 'european', style: 'acoustic', states: { relax: 0.7, focus: 0.5, explore: 0.45 } },
  { id: 'kpop_ballad', genre: 'K-pop ballad', family: 'east asian', style: 'acoustic', states: { relax: 0.75, focus: 0.45 } },
  { id: 'canzone', genre: 'canzone', family: 'european', style: 'acoustic', states: { relax: 0.6, explore: 0.6 } },
  { id: 'fado', genre: 'fado', family: 'european', style: 'acoustic', states: { relax: 0.65, explore: 0.7 } },
  { id: 'zouk', genre: 'zouk', family: 'caribbean', style: 'acoustic', states: { relax: 0.6, energize: 0.55, explore: 0.5 } },
  { id: 'gospel', genre: 'gospel', family: 'soul & r&b', style: 'acoustic', states: { energize: 0.6, relax: 0.5 } },
  { id: 'motown', genre: 'motown', family: 'soul & r&b', style: 'acoustic', states: { energize: 0.7, relax: 0.45 } },
  { id: 'disco', genre: 'disco', family: 'soul & r&b', style: 'electronic', states: { energize: 0.85, explore: 0.3 } },
  { id: 'house', genre: 'house', family: 'electronic', style: 'electronic', states: { energize: 0.85, focus: 0.5 } },
  { id: 'uk_garage', genre: 'UK garage', family: 'electronic', style: 'electronic', states: { energize: 0.75, focus: 0.45 } },
  { id: 'drum_and_bass', genre: 'drum & bass', family: 'electronic', style: 'electronic', states: { energize: 0.9, focus: 0.45, explore: 0.45 } },
  { id: 'dubstep', genre: 'dubstep', family: 'electronic', style: 'electronic', states: { energize: 0.85, explore: 0.6 } },
  { id: 'pop_punk', genre: 'pop punk', family: 'rock', style: 'acoustic', states: { energize: 0.85 } },
  { id: 'classic_rock', genre: 'classic rock', family: 'rock', style: 'acoustic', states: { energize: 0.75, focus: 0.4, explore: 0.35 } },
  { id: 'grunge', genre: 'grunge', family: 'rock', style: 'acoustic', states: { energize: 0.7, explore: 0.45 } },
  { id: 'trap_metal', genre: 'trap metal', family: 'rock', style: 'electronic', states: { energize: 0.85, explore: 0.5 } },
  { id: 'goth', genre: 'goth', family: 'rock', style: 'electronic', states: { explore: 0.7, focus: 0.4 } },
  { id: 'uk_drill', genre: 'UK / NY drill', family: 'hip-hop', style: 'electronic', states: { energize: 0.7, explore: 0.55 } },
  { id: 'chinese_hiphop', genre: 'Chinese hip-hop', family: 'hip-hop', style: 'lofi', states: { explore: 0.8, energize: 0.55, focus: 0.4 } },
  { id: 'jpop', genre: 'J-pop', family: 'east asian', style: 'electronic', states: { energize: 0.7, explore: 0.55 } },
  { id: 'latin_pop', genre: 'latin pop', family: 'latin', style: 'electronic', states: { energize: 0.7, relax: 0.35 } },
  { id: 'latin_trap', genre: 'latin trap', family: 'latin', style: 'electronic', states: { energize: 0.7, explore: 0.5 } },
  { id: 'funk_carioca', genre: 'funk carioca', family: 'latin', style: 'electronic', states: { energize: 0.8, explore: 0.6 } },
  { id: 'salsa', genre: 'salsa', family: 'latin', style: 'acoustic', states: { energize: 0.8, explore: 0.55 } },
  { id: 'cumbia', genre: 'cumbia', family: 'latin', style: 'acoustic', states: { energize: 0.7, explore: 0.6 } },
  { id: 'banda', genre: 'banda / norteño', family: 'latin', style: 'acoustic', states: { explore: 0.8, energize: 0.6, relax: 0.3 } },
  { id: 'dancehall', genre: 'dancehall', family: 'caribbean', style: 'electronic', states: { energize: 0.8, explore: 0.5 } },
  { id: 'ska', genre: 'ska', family: 'caribbean', style: 'acoustic', states: { energize: 0.75, explore: 0.5 } },
  { id: 'afrobeat_classic', genre: 'afrobeat', family: 'african', style: 'acoustic', states: { energize: 0.75, explore: 0.7 } },
  { id: 'big_band', genre: 'big band', family: 'jazz & blues', style: 'acoustic', states: { energize: 0.6, explore: 0.55 } },
  { id: 'bluegrass', genre: 'bluegrass', family: 'folk & country', style: 'acoustic', states: { explore: 0.65, energize: 0.55, relax: 0.35 } },
  { id: 'polka', genre: 'polka', family: 'european', style: 'acoustic', states: { explore: 0.7, energize: 0.65 } },
  { id: 'flamenco', genre: 'flamenco', family: 'european', style: 'acoustic', states: { explore: 0.75, energize: 0.5 } },
  { id: 'chaabi', genre: 'chaabi', family: 'arabic', style: 'acoustic', states: { explore: 0.85, energize: 0.5 } },
  { id: 'classical_arabic_tarab', genre: 'Arabic tarab', family: 'arabic', style: 'acoustic', states: { explore: 0.85, relax: 0.5 } },
];

export const NODE_BY_ID: Record<string, MusicNode> = Object.fromEntries(MUSIC_NODES.map((n) => [n.id, n]));

export const STATE_TARGET: Record<Goal, SensoryPoint> = {
  focus: { motion: 0.25, noise: 0.35 },
  energize: { motion: 0.8, noise: 0.55 },
  relax: { motion: 0.1, noise: 0.15 },
  explore: { motion: 0.5, noise: 0.5 },
};

export function stateFit(goal: Goal, point: SensoryPoint): number {
  const t = STATE_TARGET[goal];
  const d2 = (point.motion - t.motion) ** 2 + (point.noise - t.noise) ** 2;
  return Math.exp(-d2 / (2 * 0.3 ** 2));
}

export function defaultWeight(node: MusicNode, goal: Goal): number {
  return node.states[goal] ?? 0;
}

export function mapWeight(map: StateMusicMap, goal: Goal, node: MusicNode): { weight: number; n: number; learned: boolean } {
  const cell = map.cells[`${goal}|${node.id}`];
  if (!cell) return { weight: defaultWeight(node, goal), n: 0, learned: false };
  return { weight: cell.mean, n: cell.n, learned: true };
}

export function updateStateMusic(map: StateMusicMap, goal: Goal, node: MusicNode, reward: number): StateMusicMap {
  const key = `${goal}|${node.id}`;
  const prev: MapCell | undefined = map.cells[key];
  const base = defaultWeight(node, goal);
  const n = (prev?.n ?? 0) + 1;
  // two pseudo-observations at the default weight keep a sparse map near its prior
  const mean = prev ? prev.mean + (reward - prev.mean) / n : (2 * base + reward) / 3;
  return { cells: { ...map.cells, [key]: { n, mean: clamp(mean, 0, 1) } } };
}

export function mappingRows(map: StateMusicMap, goal: Goal): { node: MusicNode; weight: number; n: number; learned: boolean }[] {
  return MUSIC_NODES.filter((n) => defaultWeight(n, goal) > 0.05 || map.cells[`${goal}|${n.id}`])
    .map((node) => ({ node, ...mapWeight(map, goal, node) }))
    .sort((a, b) => b.weight - a.weight);
}
