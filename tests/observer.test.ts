import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAgentMapping, requestAgents, validateAgentResult, type AgentRequest, type AgentResult } from '../src/agent/model';

const input: AgentRequest = {
  kind: 'like', goal: 'focus', musicId: 'folk', genre: 'folk',
  context: { activity: 'walk', noiseBand: 'quiet', timeOfDay: 'morning', simulated: true },
  history: [], mapping: { weight: 0.4, n: 0 }, alreadyRated: false,
};

function result(weight = 0.55): AgentResult {
  return {
    model: 'llama3.2:3b',
    observer: { analysis: 'A first like provides positive but limited evidence for folk during Focus.', signal: 'positive', confidence: 0.6 },
    mapper: { reason: 'I propose a modest increase, since the observer found only one explicit rating.', goal: 'focus', musicId: 'folk', weight },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('model-driven agent mapping', () => {
  it('applies the weight selected by the mapper rather than a reward formula', () => {
    const map = { cells: { 'relax|folk': { n: 3, mean: 0.8 } } };
    const updated = applyAgentMapping(map, input, result(0.57));
    expect(updated.cells['focus|folk']).toEqual({ n: 1, mean: 0.57 });
    expect(updated.cells['relax|folk']).toBe(map.cells['relax|folk']);
    expect(map.cells).not.toHaveProperty('focus|folk');
  });

  it.each([NaN, Infinity, -0.1, 1.1, 0.7, 0.3])('rejects invalid, excessive, or wrong-direction weights: %s', (weight) => {
    expect(() => validateAgentResult(result(weight), input)).toThrow();
  });

  it('rejects proposals targeting another state or genre', () => {
    const answer = result();
    answer.mapper.goal = 'relax';
    expect(() => validateAgentResult(answer, input)).toThrow();
    answer.mapper.goal = 'focus';
    answer.mapper.musicId = 'bedroom_pop';
    expect(() => validateAgentResult(answer, input)).toThrow();
  });

  it('rejects a contradictory observer signal and missing reports', () => {
    const answer = result();
    answer.observer.signal = 'negative';
    expect(() => validateAgentResult(answer, input)).toThrow();
    expect(() => validateAgentResult({}, input)).toThrow();
    expect(() => validateAgentResult(null, input)).toThrow();
  });

  it('leaves map and counts untouched on a switch after a like', () => {
    const request = { ...input, kind: 'switch' as const, alreadyRated: true, mapping: { weight: 0.55, n: 1 } };
    const answer = result(0.55);
    answer.observer.signal = 'none';
    const map = { cells: { 'focus|folk': { n: 1, mean: 0.55 } } };
    expect(applyAgentMapping(map, request, answer)).toBe(map);
    answer.mapper.weight = 0.5;
    expect(() => applyAgentMapping(map, request, answer)).toThrow();
  });

  it('does not change weights or create cells for an unrated switch', () => {
    const request = { ...input, kind: 'switch' as const };
    const answer = result(0.4);
    answer.observer.signal = 'none';
    const map = { cells: {} };
    expect(applyAgentMapping(map, request, answer)).toBe(map);
  });

  it('rejects a stale result after the same mapping was updated or cleared', () => {
    expect(() => applyAgentMapping({ cells: { 'focus|folk': { n: 1, mean: 0.5 } } }, input, result())).toThrow('Stale');
    const request = { ...input, mapping: { n: 1, weight: 0.5 } };
    expect(() => applyAgentMapping({ cells: {} }, request, result())).toThrow('Stale');
  });

  it('accepts a bounded negative update only on a dislike', () => {
    const answer = result(0.25);
    answer.observer.signal = 'negative';
    const request = { ...input, kind: 'dislike' as const };
    expect(applyAgentMapping({ cells: {} }, request, answer).cells['focus|folk'].mean).toBe(0.25);
    answer.mapper.weight = 0.45;
    expect(() => validateAgentResult(answer, request)).toThrow();
  });

  it('requests actual reports from the local backend', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result()), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const answer = await requestAgents(input, new AbortController().signal);
    expect(answer.model).toBe('llama3.2:3b');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(input);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/agents');
  });

  it('reports model failures instead of substituting heuristic messages', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Unavailable', { status: 503 })));
    await expect(requestAgents(input, new AbortController().signal)).rejects.toThrow('mapping was not changed');
  });

  it('passes cancellation to the HTTP request', async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_url, init) => {
      expect(init.signal.aborted).toBe(true);
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }));
    await expect(requestAgents(input, controller.signal)).rejects.toThrow('Aborted');
  });
});
