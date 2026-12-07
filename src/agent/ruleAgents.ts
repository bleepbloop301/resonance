// Rule-based Observer → Mapper: the same two-agent hand-off as the LLM path, run in the browser
// when no model is reachable (e.g. a static deploy without an LLM key). The Mapper consumes the
// Observer's report (signal + confidence), never the raw tap, and obeys the same constraints the
// LLM Mapper is validated against: ±0.25 max, direction follows the signal, exact no-op otherwise.
import type { AgentRequest, AgentResult } from './model';

export const RULE_MODEL = 'rule-based agents';

const GOAL_WORD = { focus: 'focus', energize: 'energy', relax: 'relaxation', explore: 'exploration' } as const;

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}

export function ruleObserver(request: AgentRequest): AgentResult['observer'] {
  const same = request.history.filter((h) => h.goal === request.goal && h.musicId === request.musicId);
  const likes = same.filter((h) => h.feedback === 'like').length;
  const dislikes = same.filter((h) => h.feedback === 'dislike').length;
  const signal = request.alreadyRated ? 'none' : request.kind === 'like' ? 'positive' : request.kind === 'dislike' ? 'negative' : 'none';
  const agreeing = signal === 'positive' ? likes : signal === 'negative' ? dislikes : 0;
  const conflicting = signal === 'positive' ? dislikes : signal === 'negative' ? likes : 0;
  const confidence = signal === 'none' ? 0.9 : round(Math.min(0.9, Math.max(0.3, 0.55 + 0.1 * agreeing - 0.15 * conflicting)));
  const tap = request.kind === 'dislike' ? '"Not for me"' : request.kind === 'switch' ? '"Switch"' : `"${request.kind}"`;
  const ctx = `${request.context.activity}, ${request.context.noiseBand} noise, ${request.context.timeOfDay}`;
  const past = same.length === 0
    ? `There are no earlier ratings for ${request.genre} while wanting ${GOAL_WORD[request.goal]}.`
    : `Earlier for this pairing: ${likes} like${likes === 1 ? '' : 's'} and ${dislikes} dislike${dislikes === 1 ? '' : 's'}.`;
  const read = request.alreadyRated
    ? 'This song was already rated, so this tap adds no new preference evidence.'
    : signal === 'none'
      ? 'This tap carries no new preference signal, so the Mapper should hold the weight.'
      : signal === 'positive'
        ? `I read this as a preference for ${request.genre} when wanting ${GOAL_WORD[request.goal]}${conflicting ? ', though it conflicts with an earlier dislike, so treat it cautiously' : ''}.`
        : `I read this as a dislike of this recording, not necessarily the whole genre${conflicting ? ', and it conflicts with an earlier like' : ''}; a cautious decrease fits.`;
  return {
    analysis: `The listener tapped ${tap} on a ${request.genre} track while wanting ${GOAL_WORD[request.goal]}. The context (${ctx}) is simulated, so I don't treat it as evidence of mood. ${past} ${read}`,
    signal,
    confidence,
  };
}

export function ruleMapper(request: AgentRequest, observer: AgentResult['observer']): AgentResult['mapper'] {
  const w = request.mapping.weight;
  if (observer.signal === 'none') {
    return {
      goal: request.goal, musicId: request.musicId, weight: w,
      reason: `The Observer reported no new preference signal, so I propose keeping ${request.genre} at ${w.toFixed(2)} for ${request.goal}. Holding avoids double-counting earlier ratings. Future recommendations are unaffected by this tap.`,
    };
  }
  // Step shrinks as the cell gathers evidence (n) and scales with the Observer's confidence.
  const step = Math.min(0.25, 0.2 * observer.confidence / Math.sqrt(1 + request.mapping.n));
  const dir = observer.signal === 'positive' ? 1 : -1;
  const weight = round(Math.min(1, Math.max(0, w + dir * step)));
  return {
    goal: request.goal, musicId: request.musicId, weight,
    reason: `The Observer read a ${observer.signal} signal with confidence ${observer.confidence.toFixed(2)}. With ${request.mapping.n} earlier update${request.mapping.n === 1 ? '' : 's'} on this cell, I propose a ${dir > 0 ? 'raise' : 'cut'} of ${Math.abs(weight - w).toFixed(2)}, from ${w.toFixed(2)} to ${weight.toFixed(2)}. This only shifts how often ${request.genre} is offered for ${request.goal}; other genres keep their weights.`,
  };
}

export function runRuleAgents(request: AgentRequest): AgentResult {
  const observer = ruleObserver(request);
  return { model: RULE_MODEL, observer, mapper: ruleMapper(request, observer) };
}
