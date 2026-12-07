import type { Goal, Style } from './types';

export const GOALS: Goal[] = ['focus', 'energize', 'relax', 'explore'];

export const STYLES: Style[] = ['ambient', 'lofi', 'electronic', 'acoustic'];

export const INSTRUMENTS = ['pad', 'bass', 'lead', 'arp', 'kick', 'snare', 'hat', 'noise'] as const;

export const STYLE_INSTRUMENTS: Record<Style, string[]> = {
  ambient: ['pad', 'bass', 'lead', 'noise'],
  lofi: ['pad', 'bass', 'lead', 'kick', 'snare', 'hat', 'noise'],
  electronic: ['pad', 'bass', 'lead', 'arp', 'kick', 'snare', 'hat'],
  acoustic: ['pad', 'bass', 'lead', 'hat'],
};

export const GOAL_BPM: Record<Goal, [number, number]> = {
  focus: [84, 110],
  energize: [116, 140],
  relax: [58, 88],
  explore: [90, 132],
};

export const GOAL_INTENSITY: Record<Goal, [number, number]> = {
  focus: [0.25, 0.55],
  energize: [0.62, 0.95],
  relax: [0.12, 0.42],
  explore: [0.3, 0.8],
};

export const KEYS = ['Am', 'Cm', 'Dm', 'Em', 'Fm', 'Gm', 'C', 'D', 'E', 'G', 'A', 'Bb'];

export const EXPLORATION_WEIGHT = 0.12;
export const TRANSITION_WEIGHT = 0.15;
export const PRIOR_WEIGHT = 3;
export const DEFAULT_TARGET_CADENCE = 115;
