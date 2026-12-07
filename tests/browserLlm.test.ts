import { afterEach, describe, expect, it, vi } from 'vitest';

const replies: unknown[] = [];
const create = vi.fn(async (_req: unknown) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(replies.shift()) } }] }));
vi.mock('@mlc-ai/web-llm', () => ({ CreateMLCEngine: vi.fn(async () => ({ chat: { completions: { create } } })) }));

import { BROWSER_MODEL_LABEL, loadBrowserLlm, runBrowserAgents } from '../src/agent/browserLlm';
import { validateAgentResult, type AgentRequest } from '../src/agent/model';

const request: AgentRequest = {
  kind: 'dislike', goal: 'energize', musicId: 'dubstep', genre: 'dubstep', alreadyRated: false,
  context: { activity: 'run', noiseBand: 'loud', timeOfDay: 'morning', simulated: true },
  history: [], mapping: { weight: 0.85, n: 0 },
};

afterEach(() => vi.unstubAllGlobals());

describe('in-browser LLM agents', () => {
  it('refuses to load without WebGPU', async () => {
    vi.stubGlobal('navigator', {});
    await expect(loadBrowserLlm(() => undefined)).rejects.toThrow('WebGPU');
  });
  it('runs Observer then Mapper on the in-browser model with schema-constrained JSON', async () => {
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('localStorage', { setItem: vi.fn(), getItem: vi.fn() });
    await loadBrowserLlm(() => undefined);
    replies.push(
      { analysis: 'The listener tapped Not for me on a dubstep track while wanting energy. The context is simulated, and there are no earlier ratings.', signal: 'negative', confidence: 0.5 },
      { reason: 'The Observer reported one dislike of this recording. I propose a small cut. Other genres are unaffected.', goal: 'energize', musicId: 'dubstep', weight: 0.75 },
    );
    const result = await runBrowserAgents(request, new AbortController().signal);
    expect(create).toHaveBeenCalledTimes(2);
    const first = create.mock.calls[0][0] as { response_format: { type: string; schema: string } };
    expect(first.response_format.type).toBe('json_object');
    expect(JSON.parse(first.response_format.schema)).toHaveProperty('properties');
    expect(result.model).toBe(BROWSER_MODEL_LABEL);
    expect(() => validateAgentResult(result, request)).not.toThrow();
  });
});
