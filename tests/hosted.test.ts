import { describe, expect, it, vi } from 'vitest';
import { createHostedCaller, hostedConfig, runAgents } from '../server/agents';
import { runRuleAgents } from '../src/agent/ruleAgents';
import { applyAgentMapping, validateAgentResult, type AgentRequest } from '../src/agent/model';
import { MUSIC_NODES } from '../src/maps/musicMap';
import { TRACKS } from '../src/audio/tracks';

const base: AgentRequest = {
  kind: 'like', goal: 'relax', musicId: 'bossa_nova', genre: 'bossa nova', alreadyRated: false,
  context: { activity: 'still', noiseBand: 'quiet', timeOfDay: 'evening', simulated: true },
  history: [], mapping: { weight: 0.5, n: 0 },
};

describe('music map', () => {
  it('has recordings for every genre and no recordings outside the map', () => {
    const ids = new Set(MUSIC_NODES.map((n) => n.id));
    for (const node of MUSIC_NODES) expect(TRACKS.some((t) => t.musicId === node.id), node.id).toBe(true);
    for (const track of TRACKS) expect(ids.has(track.musicId), track.id).toBe(true);
    expect(MUSIC_NODES.length).toBeGreaterThanOrEqual(40);
  });
  it('offers at least six genres for every state', () => {
    for (const goal of ['focus', 'energize', 'relax', 'explore'] as const) {
      expect(MUSIC_NODES.filter((n) => (n.states[goal] ?? 0) >= 0.5).length, goal).toBeGreaterThanOrEqual(6);
    }
  });
});

describe('rule-based Observer → Mapper', () => {
  const kinds = ['like', 'dislike', 'neutral', 'skip', 'switch'] as const;
  for (const kind of kinds) for (const alreadyRated of [false, true]) for (const weight of [0, 0.1, 0.5, 0.95, 1]) {
    it(`passes the same validator as the LLM path: ${kind} rated=${alreadyRated} w=${weight}`, () => {
      const request = { ...base, kind, alreadyRated, mapping: { weight, n: 1 } };
      const result = runRuleAgents(request);
      expect(() => validateAgentResult(result, request)).not.toThrow();
      expect(() => applyAgentMapping({ cells: { 'relax|bossa_nova': { n: 1, mean: weight } } }, request, result)).not.toThrow();
    });
  }
  it('the Mapper moves less as evidence accumulates', () => {
    const early = runRuleAgents({ ...base, mapping: { weight: 0.5, n: 0 } }).mapper.weight - 0.5;
    const late = runRuleAgents({ ...base, mapping: { weight: 0.5, n: 8 } }).mapper.weight - 0.5;
    expect(early).toBeGreaterThan(late);
    expect(late).toBeGreaterThan(0);
  });
});

describe('hosted (OpenAI-compatible) mode', () => {
  it('is off unless all three https env values are set', () => {
    expect(hostedConfig({})).toBeNull();
    expect(hostedConfig({ LLM_BASE_URL: 'http://x.test/v1', LLM_API_KEY: 'k', LLM_MODEL: 'm' })).toBeNull();
    expect(hostedConfig({ LLM_BASE_URL: 'https://x.test/v1/', LLM_API_KEY: 'k', LLM_MODEL: 'llama-3.1-8b-instant' }))
      .toEqual({ baseUrl: 'https://x.test/v1', apiKey: 'k', model: 'llama-3.1-8b-instant' });
  });
  it('runs Observer then Mapper through chat/completions with the key in a header', async () => {
    const replies = [
      { analysis: 'The listener liked a bossa nova track while wanting relaxation; the context is simulated and there are no earlier ratings.', signal: 'positive', confidence: 0.6 },
      { reason: 'The Observer found a single like. I propose a modest raise. Other genres are unchanged.', goal: 'relax', musicId: 'bossa_nova', weight: 0.6 },
    ];
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(replies.shift()) } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const config = { baseUrl: 'https://x.test/v1', apiKey: 'secret', model: 'llama-3.1-8b-instant' };
    const result = await runAgents(base, { model: config.model, callModel: createHostedCaller(config, fetcher as typeof fetch) });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][0]).toBe('https://x.test/v1/chat/completions');
    expect((fetcher.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe('Bearer secret');
    const second = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(second.messages[1].content).toContain('"signal":"positive"');
    expect(result.mapper.weight).toBe(0.6);
  });
});

describe('agent evidence', () => {
  it('combines history across states and context fit', async () => {
    const { agentFacts } = await import('../server/agents');
    const f = agentFacts({
      ...base, goal: 'relax', musicId: 'bossa_nova', genre: 'bossa nova',
      context: { activity: 'run', noiseBand: 'loud', timeOfDay: 'evening', simulated: true },
      history: [
        { goal: 'relax', musicId: 'bossa_nova', feedback: 'like', activity: 'still', noiseBand: 'quiet' },
        { goal: 'focus', musicId: 'bossa_nova', feedback: 'like', activity: 'still', noiseBand: 'quiet' },
        { goal: 'relax', musicId: 'quiet_storm', feedback: 'dislike', activity: 'still', noiseBand: 'quiet' },
      ],
    });
    expect(f).toMatchObject({ desiredState: 'relax', contextFit: 'unusual', sameStateGenre: { likes: 1, dislikes: 0 }, sameGenreOtherStates: { likes: 1 }, sameStateOtherGenres: { disliked: ['quiet storm'] } });
  });
  it('the rule Mapper steps more on consistent evidence than on a first rating in an unusual context', () => {
    const first = runRuleAgents({ ...base, context: { activity: 'run', noiseBand: 'loud', timeOfDay: 'night', simulated: true } });
    const repeat = runRuleAgents({ ...base, history: [
      { goal: 'relax', musicId: 'bossa_nova', feedback: 'like', activity: 'still', noiseBand: 'quiet' },
      { goal: 'focus', musicId: 'bossa_nova', feedback: 'like', activity: 'still', noiseBand: 'quiet' },
    ] });
    expect(repeat.mapper.weight - 0.5).toBeGreaterThan(first.mapper.weight - 0.5);
    expect(repeat.observer.analysis).toMatch(/Relax/);
  });
});

describe('labelMapperReason', () => {
  it('adds the state and genre when the model wrote bare numbers', async () => {
    const { labelMapperReason } = await import('../src/agent/model');
    expect(labelMapperReason('raise it nicely. 0.75 → 0.80', 'Focus', 'bedroom pop', 0.75, 0.8)).toBe('raise it nicely. Focus → bedroom pop 0.75 → 0.80');
  });
  it('replaces an existing label with the applied numbers and appends when missing', async () => {
    const { labelMapperReason } = await import('../src/agent/model');
    expect(labelMapperReason('so small nudge up ↗️. Relax → bossa nova 0.90 → 0.93', 'Relax', 'bossa nova', 0.9, 0.93)).toBe('so small nudge up ↗️. Relax → bossa nova 0.90 → 0.93');
    expect(labelMapperReason('boosting it 🎶', 'Relax', 'bossa nova', 0.5, 0.6)).toBe('boosting it 🎶 Relax → bossa nova 0.50 → 0.60');
    expect(labelMapperReason('boosting it', 'Relax', 'bossa nova', 0.5, 0.6)).toBe('boosting it. Relax → bossa nova 0.50 → 0.60');
  });
});
