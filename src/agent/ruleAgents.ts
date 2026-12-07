// Rule-based Observer → Mapper: the same two-agent hand-off as the LLM path, run in the browser
// when no model is reachable. The Mapper consumes the Observer's report (signal + confidence),
// never the raw tap, and obeys the same bounds the LLM Mapper is validated against.
import type { AgentRequest, AgentResult } from './model';

export const RULE_MODEL = 'rule-based agents';

const STATE = { focus: 'Focus', energize: 'Energize', relax: 'Relax', explore: 'Explore' } as const;

function round(x: number): number {
  return Math.round(x * 100) / 100;
}

function pick<T>(items: readonly T[], seed: number): T {
  return items[Math.abs(seed) % items.length];
}

function seedOf(request: AgentRequest): number {
  return [...`${request.musicId}${request.goal}${request.history.length}`].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) | 0;
}

export function ruleObserver(request: AgentRequest): AgentResult['observer'] {
  const same = request.history.filter((h) => h.goal === request.goal && h.musicId === request.musicId);
  const likes = same.filter((h) => h.feedback === 'like').length;
  const dislikes = same.filter((h) => h.feedback === 'dislike').length;
  const signal = request.alreadyRated ? 'none' : request.kind === 'like' ? 'positive' : request.kind === 'dislike' ? 'negative' : 'none';
  const agreeing = signal === 'positive' ? likes : signal === 'negative' ? dislikes : 0;
  const conflicting = signal === 'positive' ? dislikes : signal === 'negative' ? likes : 0;
  const confidence = signal === 'none' ? 0.9 : round(Math.min(0.9, Math.max(0.3, 0.55 + 0.1 * agreeing - 0.15 * conflicting)));
  const state = STATE[request.goal];
  const seed = seedOf(request);
  const past = same.length === 0 ? 'first rating here' : conflicting ? 'mixed signals before 🤔' : `${agreeing + 1}x now 🔁`;
  const analysis = signal === 'positive'
    ? `${pick(['they liked', 'thumbs up on', 'into'], seed)} ${request.genre} for ${state} ${pick(['🎧', '💚', '🔥'], seed)} ${past}`
    : signal === 'negative'
      ? `${pick(['nope on', 'passed on', 'not feeling'], seed)} this ${request.genre} track for ${state} 🙅 ${past}, prob just this song`
      : `no new rating on ${request.genre} for ${state}, nothing to change 👌`;
  return { analysis, signal, confidence };
}

export function ruleMapper(request: AgentRequest, observer: AgentResult['observer']): AgentResult['mapper'] {
  const w = request.mapping.weight;
  const state = STATE[request.goal];
  if (observer.signal === 'none') {
    return { goal: request.goal, musicId: request.musicId, weight: w, reason: `holding ${state} → ${request.genre} at ${w.toFixed(2)} 👍` };
  }
  // Step grows with the Observer's confidence and shrinks as the cell gathers evidence.
  const step = Math.min(0.25, Math.max(0.03, 0.2 * observer.confidence / Math.sqrt(1 + request.mapping.n)));
  const dir = observer.signal === 'positive' ? 1 : -1;
  const weight = round(Math.min(1, Math.max(0, w + dir * step)));
  const vibe = dir > 0 ? (step > 0.1 ? 'bumping it up 📈' : 'small nudge up ⬆️') : (step > 0.1 ? 'turning it down 📉' : 'tiny nudge down ⬇️');
  return {
    goal: request.goal, musicId: request.musicId, weight,
    reason: `got it, ${vibe} ${state} → ${request.genre} ${w.toFixed(2)} → ${weight.toFixed(2)}`,
  };
}

export function runRuleAgents(request: AgentRequest): AgentResult {
  const observer = ruleObserver(request);
  return { model: RULE_MODEL, observer, mapper: ruleMapper(request, observer) };
}
