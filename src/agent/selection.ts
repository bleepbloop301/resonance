import type { PlanContext, ScoredAction } from './types';
import { contextKey, getCell } from './policy';
import { mapWeight, NODE_BY_ID } from '../maps/musicMap';

export interface SelectionReport {
  mode: 'exploit' | 'explore';
  reason: string;
  summary: string;
}

export function selectRecommendation(scored: ScoredAction[], ctx: PlanContext, recentMusicIds: readonly string[] = []): {
  selected: ScoredAction;
  candidates: ScoredAction[];
  selection: SelectionReport;
} {
  const recent = recentMusicIds.slice(-4);
  const ranked = scored.map((candidate) => {
    const mapping = mapWeight(ctx.stateMap, ctx.goal, NODE_BY_ID[candidate.action.musicId]);
    const memory = getCell(ctx.memory, contextKey(ctx.goal, ctx.snapshot), candidate.action.musicId);
    const recentIndex = recent.indexOf(candidate.action.musicId);
    const recency = recentIndex < 0 ? 0 : (recentIndex - recent.length + 5) * 0.075;
    const risk = Math.max(0, 0.5 - mapping.weight) * mapping.n / (mapping.n + 2)
      + Math.max(0, 0.5 - memory.mean) * memory.n / (memory.n + 3);
    const taste = 0.65 * candidate.score + 0.35 * mapping.weight - 0.4 * risk;
    return {
      candidate,
      mapping,
      taste,
      value: taste - recency,
      discovery: 0.4 / (1 + mapping.n + memory.n) + 0.3 * taste + (recentMusicIds.includes(candidate.action.musicId) ? 0 : 0.2) - recency,
      rejected: (mapping.n >= 2 && mapping.weight < 0.4) || (memory.n >= 3 && memory.mean < 0.35),
    };
  }).sort((a, b) => b.value - a.value);

  const promising = ranked.filter((row) => !row.rejected);
  const safe = promising.length ? promising : ranked;
  const stateMatches = safe.filter((row) => row.mapping.weight > 0.05);
  const familiar = stateMatches.length ? stateMatches : safe;
  const favorites = new Set([...familiar].sort((a, b) => b.taste - a.taste).slice(0, 2).map((row) => row.candidate.action.musicId));
  const outsideFavorites = safe.filter((row) => !favorites.has(row.candidate.action.musicId) && !(row.mapping.n > 0 && row.mapping.weight >= 0.65));
  const discovery = outsideFavorites.sort((a, b) => b.discovery - a.discovery);
  const explore = ctx.planIndex % 4 === 3 && discovery.length > 0;
  const chosen = explore ? discovery[0] : familiar[0];
  const candidates = [chosen, ...familiar.filter((row) => row !== chosen), ...safe.filter((row) => row !== chosen && !familiar.includes(row))]
    .slice(0, 3).map((row) => row.candidate);
  const mode = explore ? 'explore' : 'exploit';
  const reason = `${explore ? 'Discovery beyond favorites' : 'Following current mappings'} · ${ctx.goal} → ${chosen.candidate.action.genre} ${chosen.mapping.weight.toFixed(2)} (n=${chosen.mapping.n}) · 3 map-led picks per discovery slot · ${ctx.blockedTrackIds?.length ?? 0} recordings blocked`;
  const summary = `${mode === 'explore' ? 'exploring' : 'map-led'} · ${ctx.goal} → ${chosen.candidate.action.genre} ${chosen.mapping.weight.toFixed(2)}`;
  return { selected: chosen.candidate, candidates, selection: { mode, reason, summary } };
}
