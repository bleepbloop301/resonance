import type { Activity, FeedbackKind, Goal, NoiseBand, StateMusicMap } from './types';

export interface AgentRequest {
  kind: FeedbackKind | 'switch';
  goal: Goal;
  musicId: string;
  genre: string;
  context: { activity: Activity; noiseBand: NoiseBand; timeOfDay: string; simulated: true };
  history: { goal: Goal; musicId: string; feedback?: FeedbackKind; activity: Activity; noiseBand: NoiseBand }[];
  mapping: { weight: number; n: number };
  alreadyRated: boolean;
}

export interface AgentResult {
  model: string;
  observer: { analysis: string; signal: 'positive' | 'negative' | 'none'; confidence: number };
  mapper: { reason: string; goal: Goal; musicId: string; weight: number };
}

export interface AgentHealth {
  ready: boolean;
  model: string;
  error?: string;
}

export async function agentHealth(signal?: AbortSignal): Promise<AgentHealth> {
  const response = await fetch('/api/agents/health', { signal: AbortSignal.any([AbortSignal.timeout(5000), ...(signal ? [signal] : [])]) });
  // 503 with a JSON body means "reachable, but no model configured"; anything else is unreachable.
  if (!response.ok && response.status !== 503) throw new Error('AI service is unavailable.');
  if (!(response.headers.get('content-type') ?? '').includes('application/json')) throw new Error('AI service is unavailable.');
  const value = await response.json();
  if (typeof value.ready !== 'boolean' || typeof value.model !== 'string') throw new Error('Invalid AI service status.');
  return value;
}

export function validateAgentResult(value: unknown, request: AgentRequest): AgentResult {
  if (!value || typeof value !== 'object') throw new Error('Invalid AI report. No mapping change applied.');
  const result = value as AgentResult;
  const signal = request.alreadyRated ? 'none' : request.kind === 'like' ? 'positive' : request.kind === 'dislike' ? 'negative' : 'none';
  const weight = result.mapper?.weight;
  const delta = weight - request.mapping.weight;
  const noChange = signal === 'none';
  const text = (x: unknown, max: number) => typeof x === 'string' && x.trim().length > 0 && x.length <= max;
  if (!text(result.model, 100) || !text(result.observer?.analysis, 4000) || !text(result.mapper?.reason, 4000)
    || result.observer?.signal !== signal || !Number.isFinite(result.observer?.confidence)
    || result.observer.confidence < 0 || result.observer.confidence > 1
    || result.mapper?.goal !== request.goal || result.mapper.musicId !== request.musicId
    || !Number.isFinite(weight) || weight < 0 || weight > 1 || Math.abs(delta) > 0.250001
    || (noChange && Math.abs(delta) > 0.000001)
    || (signal === 'positive' && delta < -0.000001) || (signal === 'negative' && delta > 0.000001)) {
    throw new Error('AI proposed an invalid mapping change. Nothing was applied.');
  }
  return result;
}

export async function requestAgents(request: AgentRequest, signal: AbortSignal): Promise<AgentResult> {
  const response = await fetch('/api/agents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal: AbortSignal.any([signal, AbortSignal.timeout(125000)]),
  });
  if (!response.ok) throw new Error('The model could not answer, so its mapping was not changed.');
  return validateAgentResult(await response.json(), request);
}

export function applyAgentMapping(map: StateMusicMap, request: AgentRequest, result: AgentResult): StateMusicMap {
  validateAgentResult(result, request);
  if (request.alreadyRated || !['like', 'dislike', 'neutral'].includes(request.kind)) return map;
  const key = `${request.goal}|${request.musicId}`;
  const cell = map.cells[key];
  if ((cell?.n ?? 0) !== request.mapping.n || (cell && Math.abs(cell.mean - request.mapping.weight) > 0.000001)) {
    throw new Error('Mapping changed while the AI was analyzing. Stale proposal discarded.');
  }
  return { cells: { ...map.cells, [key]: { n: request.mapping.n + 1, mean: result.mapper.weight } } };
}

// The Mapper's message always ends with the exact change it made ("Relax → bossa nova 0.60 → 0.70"),
// whatever the model wrote: a trailing number change (with or without a label) is replaced by the real one.
export function labelMapperReason(reason: string, state: string, genre: string, from: number, to: number): string {
  let text = reason.trim();
  const tail = text.match(/\d(?:\.\d+)?\s*→\s*\d(?:\.\d+)?\s*\.?\s*$/);
  if (tail) {
    text = text.slice(0, tail.index);
    const lastStop = Math.max(text.lastIndexOf('.'), text.lastIndexOf('!'), text.lastIndexOf('?'));
    if (text.slice(lastStop + 1).includes('→')) text = text.slice(0, lastStop + 1);
    text = text.trimEnd();
  }
  if (text && /[\p{L}\p{N}]$/u.test(text)) text += '.';
  return `${text} ${state} → ${genre} ${from.toFixed(2)} → ${to.toFixed(2)}`.trim();
}
