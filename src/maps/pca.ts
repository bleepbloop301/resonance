import type { Goal, StateMusicMap } from '../agent/types';
import { MUSIC_NODES, mapWeight } from './musicMap';

const GOALS: Goal[] = ['focus', 'energize', 'relax', 'explore'];
const FAMILIES = Array.from(new Set(MUSIC_NODES.map((n) => n.family))).sort();

export interface ProjectedGenre {
  id: string;
  genre: string;
  family: string;
  x: number;
  y: number;
  weight: number;
  n: number;
  learned: boolean;
}

export interface PcaProjection {
  points: ProjectedGenre[];
  explained: [number, number];
  loadings: { label: string; pc1: number; pc2: number }[];
}

function normalize(v: number[]): number[] {
  const len = Math.hypot(...v) || 1;
  return v.map((x) => x / len);
}

function topEigen(c: number[][], deflate?: { vec: number[]; val: number }): { vec: number[]; val: number } {
  const d = c.length;
  let v = normalize(Array.from({ length: d }, (_, i) => 1 / (1 + i * 0.35)));
  for (let iter = 0; iter < 240; iter++) {
    let w = c.map((row) => row.reduce((s, x, j) => s + x * v[j], 0));
    if (deflate) {
      const vd = v.reduce((s, x, i) => s + x * deflate.vec[i], 0);
      w = w.map((x, i) => x - deflate.val * deflate.vec[i] * vd);
    }
    v = normalize(w);
  }
  const av = c.map((row) => row.reduce((s, x, j) => s + x * v[j], 0));
  const val = v.reduce((s, x, i) => s + x * av[i], 0);
  return { vec: v, val };
}

function orient(vec: number[]): number[] {
  let best = 0;
  for (let i = 1; i < vec.length; i++) if (Math.abs(vec[i]) > Math.abs(vec[best])) best = i;
  return vec[best] < 0 ? vec.map((x) => -x) : vec;
}

/** PCA over a per-genre signature: weight under each state plus family one-hot. */
export function pcaProject(map: StateMusicMap, goal: Goal): PcaProjection {
  const rows = MUSIC_NODES.map((node) => {
    const weights = GOALS.map((g) => mapWeight(map, g, node).weight);
    const fam = FAMILIES.map((f) => (node.family === f ? 1 : 0));
    return { node, row: [...weights, ...fam], weight: mapWeight(map, goal, node) };
  });
  const n = rows.length;
  const d = rows[0].row.length;
  const means = Array.from({ length: d }, (_, j) => rows.reduce((s, r) => s + r.row[j], 0) / n);
  const stds = Array.from({ length: d }, (_, j) => {
    const m = means[j];
    return Math.sqrt(rows.reduce((s, r) => s + (r.row[j] - m) ** 2, 0) / n) || 1;
  });
  const z = rows.map((r) => r.row.map((x, j) => (x - means[j]) / stds[j]));
  const cov = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (_, j) => z.reduce((s, row) => s + row[i] * row[j], 0) / (n - 1)),
  );
  const e1 = topEigen(cov);
  const e2 = topEigen(cov, e1);
  const v1 = orient(e1.vec);
  const v2 = orient(e2.vec);
  const trace = cov.reduce((s, row, i) => s + row[i], 0) || 1;
  const raw = z.map((row) => ({
    x: row.reduce((s, x, i) => s + x * v1[i], 0),
    y: row.reduce((s, x, i) => s + x * v2[i], 0),
  }));
  const xs = raw.map((p) => p.x);
  const ys = raw.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = 0.1;
  const norm = (x: number, lo: number, hi: number) => (hi - lo < 1e-9 ? 0.5 : pad + ((x - lo) / (hi - lo)) * (1 - 2 * pad));
  const points = rows.map((r, i) => ({
    id: r.node.id,
    genre: r.node.genre,
    family: r.node.family,
    x: norm(raw[i].x, minX, maxX),
    y: norm(raw[i].y, minY, maxY),
    weight: r.weight.weight,
    n: r.weight.n,
    learned: r.weight.learned,
  }));
  const labels = [...GOALS, ...FAMILIES];
  return {
    points,
    explained: [e1.val / trace, e2.val / trace],
    loadings: labels.map((label, i) => ({ label, pc1: v1[i], pc2: v2[i] })),
  };
}

export const FAMILY_COLOR: Record<string, string> = {
  'hip-hop': '#d8ff5f',
  electronic: '#8fb8ff',
  soul: '#ffb98f',
  latin: '#ff9fb5',
  african: '#c8a2ff',
  folk: '#9be8c8',
  japanese: '#e8e3a1',
  caribbean: '#8fe3ff',
};
