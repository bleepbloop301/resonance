import type { BanditState, Outcome, PersistedState, Style } from '../agent/types';

const KEY = 'resonance.v1';
const MAX_OUTCOMES = 200;

export const DEFAULT_STATE: PersistedState = {
  version: 1,
  outcomes: [],
  blockedTrackIds: [],
  bandit: { cells: {} },
  map: { cells: {} },
  preferences: { disallowedStyles: [] as Style[] },
  sessions: 0,
};

export function boundOutcomes(outcomes: Outcome[], max = MAX_OUTCOMES): Outcome[] {
  return outcomes.length > max ? outcomes.slice(outcomes.length - max) : outcomes;
}

export function mergeBandit(local: BanditState, stored: BanditState): BanditState {
  const cells = { ...stored.cells };
  for (const [k, c] of Object.entries(local.cells)) {
    const s = cells[k];
    if (!s) {
      cells[k] = { ...c };
      continue;
    }
    const n = s.n + c.n;
    cells[k] = { n, mean: (s.mean * s.n + c.mean * c.n) / n };
  }
  return { cells };
}

export function loadState(): PersistedState {
  if (typeof localStorage === 'undefined') return structuredClone(DEFAULT_STATE);
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw) as PersistedState;
    if (parsed.version !== 1 || !parsed.bandit || !Array.isArray(parsed.outcomes)) return structuredClone(DEFAULT_STATE);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      map: parsed.map ?? { cells: {} },
      outcomes: boundOutcomes(parsed.outcomes),
      blockedTrackIds: Array.isArray(parsed.blockedTrackIds)
        ? parsed.blockedTrackIds.filter((id) => typeof id === 'string')
        : [],
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

export function saveState(state: PersistedState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...state, outcomes: boundOutcomes(state.outcomes) }));
  } catch {
    // storage full or blocked: the session still runs, memory just does not persist
  }
}

export function clearState(): PersistedState {
  const fresh = { ...structuredClone(DEFAULT_STATE), sessions: 0 };
  if (typeof localStorage !== 'undefined') localStorage.removeItem(KEY);
  return fresh;
}
