// Rule-based Observer → Mapper: the same two-agent hand-off and evidence as the LLM path, run in
// the browser when no model is reachable. The Mapper consumes the Observer's report (signal,
// confidence, evidence), never the raw tap, and obeys the same bounds the LLM Mapper must.
import { agentFacts, type AgentFacts } from '../../server/agents';
import type { AgentRequest, AgentResult } from './model';

export const RULE_MODEL = 'rule-based agents';

const STATE = { focus: 'Focus', energize: 'Energize', relax: 'Relax', explore: 'Explore' } as const;

function round(x: number): number {
  return Math.round(x * 100) / 100;
}

interface Evidence { agree: number; conflict: number; general: number; typical: boolean }

function evidence(f: AgentFacts): Evidence {
  const like = f.tap === 'like';
  return {
    agree: like ? f.sameStateGenre.likes : f.sameStateGenre.dislikes,
    conflict: like ? f.sameStateGenre.dislikes : f.sameStateGenre.likes,
    general: like ? f.sameGenreOtherStates.likes - f.sameGenreOtherStates.dislikes : f.sameGenreOtherStates.dislikes - f.sameGenreOtherStates.likes,
    typical: f.contextFit === 'typical',
  };
}

export function ruleObserver(request: AgentRequest): AgentResult['observer'] {
  const f = agentFacts(request);
  const state = STATE[request.goal];
  if (f.tap === 'other') return { analysis: `no new rating on ${f.genre} for ${state}, nothing to change 👌`, signal: 'none', confidence: 0.9 };
  const e = evidence(f);
  const like = f.tap === 'like';
  const confidence = round(Math.min(0.95, Math.max(0.25, 0.5 + 0.12 * e.agree - 0.18 * e.conflict + 0.06 * Math.sign(e.general) + (e.typical ? 0.08 : -0.08))));
  const open = like ? `liked ${f.genre} for ${state} 💚` : `passed on a ${f.genre} track for ${state} 🙅`;
  const history = e.conflict
    ? `mixed history here (${f.sameStateGenre.likes}👍 ${f.sameStateGenre.dislikes}👎) 🤔`
    : e.agree
      ? `${e.agree + 1}${like ? ' likes' : ' passes'} in a row for this combo 🔁`
      : e.general > 0
        ? `first time here, but they ${like ? 'like' : 'skip'} ${f.genre} in other states too`
        : f.sameStateOtherGenres.liked.length && like
          ? `first time here; for ${state} they also liked ${f.sameStateOtherGenres.liked.slice(-2).join(' & ')}`
          : 'first rating for this combo';
  const ctx = e.typical ? `context (${f.context}) is typical for ${state}` : `context (${f.context}) is unusual for ${state}, so a bit unsure`;
  const strength = confidence >= 0.65 ? 'pretty solid signal' : confidence >= 0.45 ? 'medium signal' : 'weak signal';
  return { analysis: `${open} ${history}. ${ctx}. ${strength}${like || e.agree ? '' : ', prob just this song'}`, signal: like ? 'positive' : 'negative', confidence };
}

export function ruleMapper(request: AgentRequest, observer: AgentResult['observer']): AgentResult['mapper'] {
  const w = request.mapping.weight;
  const state = STATE[request.goal];
  const genre = request.genre;
  if (observer.signal === 'none') return { goal: request.goal, musicId: request.musicId, weight: w, reason: `holding ${state} → ${genre} at ${w.toFixed(2)} 👍` };
  const dir = observer.signal === 'positive' ? 1 : -1;
  // Step grows with the Observer's confidence, shrinks as the cell gathers evidence and near the ends.
  const room = dir > 0 ? 1 - w : w;
  const step = Math.min(0.25, Math.max(0.02, 0.3 * observer.confidence ** 2 / Math.sqrt(1 + request.mapping.n) * Math.min(1, room * 2.5)));
  // Round away from the old weight so the minimum step survives rounding.
  const raw = w + dir * step;
  const weight = Math.min(1, Math.max(0, dir > 0 ? Math.ceil(raw * 100 - 1e-9) / 100 : Math.floor(raw * 100 + 1e-9) / 100));
  const why = observer.confidence >= 0.65 ? 'evidence lines up' : observer.confidence >= 0.45 ? 'decent evidence, still early' : 'evidence is thin or mixed';
  const size = step >= 0.12 ? (dir > 0 ? 'big bump 📈' : 'big cut 📉') : step >= 0.06 ? (dir > 0 ? 'solid nudge up ⬆️' : 'solid nudge down ⬇️') : (dir > 0 ? 'small nudge up ↗️' : 'small nudge down ↘️');
  return { goal: request.goal, musicId: request.musicId, weight, reason: `${why}, so ${size}. ${state} → ${genre} ${w.toFixed(2)} → ${weight.toFixed(2)}` };
}

export function runRuleAgents(request: AgentRequest): AgentResult {
  const observer = ruleObserver(request);
  return { model: RULE_MODEL, observer, mapper: ruleMapper(request, observer) };
}
