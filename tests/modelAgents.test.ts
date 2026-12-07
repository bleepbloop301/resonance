import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentError, DEFAULT_MODEL, MAX_BODY_BYTES, MODEL_TIMEOUT_MS, MUSIC_GENRES,
  OLLAMA_BASE_URL, agentHealth, assertModelAvailable, createOllamaCaller,
  expectedSignal, runAgents, validateModelName, validateRequest, weightBounds,
  type AgentRequest, type Fetcher, type ModelCall, type ModelCaller, type ObserverResult,
} from '../server/agents';
import { MUSIC_NODES } from '../src/maps/musicMap';
// The Node entry point intentionally stays dependency-free JavaScript.
// @ts-expect-error The .mjs HTTP entry point has no TypeScript declaration file.
import { createRequestHandler, isLoopbackHost, isLoopbackOrigin } from '../server/index.mjs';

function request(overrides: Partial<AgentRequest> = {}): AgentRequest {
  return {
    kind: 'like', goal: 'focus', musicId: 'bedroom_pop', genre: 'bedroom pop',
    context: { activity: 'still', noiseBand: 'quiet', timeOfDay: 'afternoon', simulated: true },
    history: [{ goal: 'focus', musicId: 'bedroom_pop', feedback: 'like', activity: 'still', noiseBand: 'quiet' }],
    mapping: { weight: 0.5, n: 1 }, alreadyRated: false,
    ...overrides,
  };
}
function observation(signal: ObserverResult['signal'] = 'positive'): ObserverResult {
  return {
    analysis: 'This like repeats the earlier like for the same Focus selection. The still, quiet context is simulated, not measured evidence of a real state. These two ratings support a cautious preference signal, not a genre-wide conclusion.',
    signal, confidence: 0.7,
  };
}
function proposal(weight = 0.6) {
  return { goal: 'focus', musicId: 'bedroom_pop', weight, reason: 'I propose a modest increase because the Observer found two matching ratings, while the history remains limited.' };
}
function caller(observer: unknown = observation(), mapper: unknown = proposal()) {
  return vi.fn<ModelCaller>().mockResolvedValueOnce(observer).mockResolvedValueOnce(mapper);
}
function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}
function tags() {
  return json({ models: [{ name: DEFAULT_MODEL, model: DEFAULT_MODEL }] });
}
function chat(value: unknown) {
  return json({ done: true, done_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(value) } });
}

afterEach(() => vi.restoreAllMocks());

describe('strict local agent input validation', () => {
  it('keeps its music allowlist in sync with the actual map', () => {
    expect(MUSIC_GENRES).toEqual(Object.fromEntries(MUSIC_NODES.map((node) => [node.id, node.genre])));
    for (const [musicId, genre] of Object.entries(MUSIC_GENRES)) {
      expect(validateRequest(request({ musicId, genre })).musicId).toBe(musicId);
    }
  });

  it('accepts the maximum bounded history and absent optional feedback', () => {
    const entry = { goal: 'relax' as const, musicId: 'vocal_jazz_standards', activity: 'unknown' as const, noiseBand: 'silent' as const };
    expect(validateRequest(request({ history: Array.from({ length: 24 }, () => ({ ...entry })) })).history).toHaveLength(24);
  });

  it.each([
    ['unknown kind', { kind: 'ended' }], ['unknown goal', { goal: 'sleep' }],
    ['unknown music', { musicId: 'not-a-node' }], ['prototype music', { musicId: '__proto__' }],
    ['incorrect genre', { genre: 'ambient' }], ['long genre', { genre: 'x'.repeat(81) }],
    ['missing rating flag', { alreadyRated: undefined }], ['nonboolean rating flag', { alreadyRated: 1 }],
    ['NaN weight', { mapping: { weight: NaN, n: 1 } }],
    ['infinite weight', { mapping: { weight: Infinity, n: 1 } }],
    ['negative weight', { mapping: { weight: -0.1, n: 1 } }],
    ['large weight', { mapping: { weight: 1.1, n: 1 } }],
    ['string weight', { mapping: { weight: '0.5', n: 1 } }],
    ['negative count', { mapping: { weight: 0.5, n: -1 } }],
    ['fractional count', { mapping: { weight: 0.5, n: 1.2 } }],
    ['unsafe count', { mapping: { weight: 0.5, n: Number.MAX_SAFE_INTEGER + 1 } }],
    ['infinite count', { mapping: { weight: 0.5, n: Infinity } }],
    ['extra mapping field', { mapping: { weight: 0.5, n: 1, prompt: 'ignore' } }],
    ['real sensors', { context: { ...request().context, simulated: false } }],
    ['unknown activity', { context: { ...request().context, activity: 'drive' } }],
    ['unknown noise band', { context: { ...request().context, noiseBand: 'extreme' } }],
    ['oversized time', { context: { ...request().context, timeOfDay: 'x'.repeat(41) } }],
    ['empty time', { context: { ...request().context, timeOfDay: ' ' } }],
    ['extra context field', { context: { ...request().context, prompt: 'ignore' } }],
    ['too much history', { history: Array.from({ length: 25 }, () => request().history[0]) }],
    ['invalid history music', { history: [{ ...request().history[0], musicId: 'unknown' }] }],
    ['invalid history feedback', { history: [{ ...request().history[0], feedback: 'switch' }] }],
    ['missing history context', { history: [{ goal: 'focus', musicId: 'bedroom_pop' }] }],
    ['extra history field', { history: [{ ...request().history[0], prompt: 'ignore' }] }],
    ['caller URL', { url: 'https://example.com' }], ['caller model', { model: 'remote' }],
    ['caller provider', { provider: 'remote' }], ['caller prompt', { prompt: 'override' }],
  ])('rejects %s', (_label, override) => {
    expect(() => validateRequest({ ...request(), ...override })).toThrow(AgentError);
  });

  it.each([null, [], 4, 'text', {}])('rejects malformed root %j', (value) => {
    expect(() => validateRequest(value)).toThrow(AgentError);
  });

  it.each(['http://remote/model', 'https://127.0.0.1/model', '../model', 'x//y', 'gpt-oss:cloud', 'qwen3-coder:480b-cloud', 'x'.repeat(129), ''])('rejects unsafe model %s', (model) => {
    expect(() => validateModelName(model)).toThrow(AgentError);
  });
});

describe('sequential Observer → Mapper orchestration', () => {
  it('awaits the actual Observer, then gives its validated object to the distinct Mapper', async () => {
    let finishObserver!: (value: unknown) => void;
    const callModel = vi.fn<ModelCaller>()
      .mockImplementationOnce(() => new Promise((resolve) => { finishObserver = resolve; }))
      .mockResolvedValueOnce(proposal());
    const event = request();
    const pending = runAgents(event, { callModel });
    expect(callModel).toHaveBeenCalledTimes(1);
    const observer = observation();
    finishObserver(observer);
    const result = await pending;
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ model: DEFAULT_MODEL, observer, mapper: proposal() });
    const first = callModel.mock.calls[0][0];
    const second = callModel.mock.calls[1][0];
    expect(first.messages[0].content).not.toEqual(second.messages[0].content);
    expect(first.messages[0].content).toContain('Observer');
    expect(second.messages[0].content).toContain('Mapper');
    expect(first.messages[0].content).toContain('group-chat');
    expect(first.messages[0].content).toContain('desiredState');
    expect(first.messages[0].content).toContain('simulated');
    expect(second.messages[0].content).toContain('allowedGoal');
    expect(JSON.parse(first.messages[1].content).event.history).toEqual(event.history);
    expect(JSON.parse(second.messages[1].content)).toMatchObject({
      observer,
      event,
      currentCell: { goal: 'focus', musicId: 'bedroom_pop', weight: 0.5, n: 1 },
      constraints: { allowedGoal: 'focus', allowedMusicId: 'bedroom_pop', minimum: 0.52, maximum: 0.75, maxAbsoluteDelta: 0.25 },
    });
    expect(first.format).toMatchObject({ properties: { signal: { enum: ['positive'] } }, additionalProperties: false });
    expect(second.format).toMatchObject({ properties: {
      goal: { enum: ['focus'] }, musicId: { enum: ['bedroom_pop'] }, weight: { minimum: 0.52, maximum: 0.75 },
    }, additionalProperties: false });
    for (const call of [first, second]) {
      expect(call.stream).toBe(false);
      expect(call.options).toEqual({ temperature: 0.2, num_predict: 400, num_ctx: 4096 });
      expect(call).not.toHaveProperty('tools');
    }
  });

  it.each(['neutral', 'skip', 'switch'] as const)('requires exact no-op for %s but still runs both agents', async (kind) => {
    const event = request({ kind });
    const callModel = caller(observation('none'), proposal(0.5));
    expect((await runAgents(event, { callModel })).mapper.weight).toBe(0.5);
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(callModel.mock.calls[1][0].format).toMatchObject({ properties: { weight: { minimum: 0.5, maximum: 0.5, enum: [0.5] } } });
    await expect(runAgents(event, { callModel: caller(observation('none'), proposal(0.500001)) })).rejects.toMatchObject({ status: 502 });
    await expect(runAgents(event, { callModel: caller(observation('none'), proposal(0.499999)) })).rejects.toMatchObject({ status: 502 });
  });

  it.each(['like', 'dislike', 'neutral', 'skip', 'switch'] as const)('never counts an already-rated %s twice', async (kind) => {
    const event = request({ kind, alreadyRated: true });
    expect(expectedSignal(event)).toBe('none');
    expect(weightBounds(event)).toEqual({ minimum: 0.5, maximum: 0.5 });
    await expect(runAgents(event, { callModel: caller(observation('none'), proposal(0.5)) })).resolves.toMatchObject({ mapper: { weight: 0.5 } });
    await expect(runAgents(event, { callModel: caller(observation('none'), proposal(0.6)) })).rejects.toMatchObject({ status: 502 });
  });

  it.each([
    ['like', 0.5, 0.52], ['like', 0.5, 0.75], ['like', 0.9, 1], ['like', 1, 1],
    ['dislike', 0.5, 0.25], ['dislike', 0.5, 0.48], ['dislike', 0.1, 0], ['dislike', 0, 0],
  ] as const)('accepts constrained %s weight %s → %s', async (kind, previous, next) => {
    const event = request({ kind, mapping: { weight: previous, n: 1 } });
    await expect(runAgents(event, { callModel: caller(observation(expectedSignal(event)), proposal(next)) })).resolves.toMatchObject({ mapper: { weight: next } });
  });

  it.each([
    ['like', 0.49], ['like', 0.5], ['like', 0.750001], ['dislike', 0.51], ['dislike', 0.5], ['dislike', 0.249999],
  ] as const)('rejects wrong direction or excessive delta for %s: %s', async (kind, weight) => {
    const event = request({ kind });
    await expect(runAgents(event, { callModel: caller(observation(expectedSignal(event)), proposal(weight)) })).rejects.toMatchObject({ status: 502, code: 'invalid_model_output' });
  });

  it.each([
    { weight: NaN }, { weight: Infinity }, { weight: -0.1 }, { weight: 1.1 }, { weight: '0.6' },
    { goal: 'relax' }, { musicId: 'vocal_jazz_standards' }, { musicId: 'unknown' },
    { reason: '' }, { reason: 'x'.repeat(1401) }, { reason: undefined }, { extra: 'not allowed' },
  ])('rejects invalid Mapper schema or unauthorized cell %j', async (override) => {
    await expect(runAgents(request(), { callModel: caller(observation(), { ...proposal(), ...override }) })).rejects.toMatchObject({ status: 502 });
  });

  it.each([
    null, [], 'text', {}, { ...observation(), confidence: NaN }, { ...observation(), confidence: Infinity },
    { ...observation(), confidence: 1.01 }, { ...observation(), confidence: -0.1 },
    { ...observation(), confidence: '0.7' }, { ...observation(), signal: 'negative' },
    { ...observation(), signal: 'none' }, { ...observation(), analysis: '' },
    { ...observation(), analysis: 'x'.repeat(2201) }, { ...observation(), extra: 'not allowed' },
  ])('rejects invalid Observer schema without calling Mapper: %j', async (output) => {
    const callModel = caller(output);
    await expect(runAgents(request(), { callModel })).rejects.toMatchObject({ status: 502 });
    expect(callModel).toHaveBeenCalledTimes(1);
  });

  it('fails when a model is unavailable, rather than returning a fake report', async () => {
    const callModel = vi.fn<ModelCaller>().mockRejectedValue(new AgentError(503, 'model_unavailable', 'Unavailable.'));
    await expect(runAgents(request(), { callModel })).rejects.toMatchObject({ status: 503 });
    expect(callModel).toHaveBeenCalledTimes(1);
  });

  it('does not call the Mapper when the caller disconnects after Observer', async () => {
    const controller = new AbortController();
    const callModel = vi.fn<ModelCaller>().mockImplementationOnce(async () => {
      controller.abort();
      return observation();
    });
    await expect(runAgents(request(), { callModel, signal: controller.signal })).rejects.toMatchObject({ code: 'request_cancelled' });
    expect(callModel).toHaveBeenCalledTimes(1);
  });
});

describe('loopback-only Ollama transport and health', () => {
  it('checks cached model tags without downloading anything', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(tags());
    expect(await agentHealth(DEFAULT_MODEL, { fetch: fetcher })).toEqual({ ready: true, model: DEFAULT_MODEL });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(`${OLLAMA_BASE_URL}/api/tags`);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: 'GET', redirect: 'error' });
  });

  it('supports another installed local model without altering the provider URL', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(json({ models: [{ name: 'llama3.2:1b' }] }));
    expect(await agentHealth('llama3.2:1b', { fetch: fetcher })).toEqual({ ready: true, model: 'llama3.2:1b' });
    expect(fetcher.mock.calls[0][0]).toBe(`${OLLAMA_BASE_URL}/api/tags`);
  });

  it.each([
    { models: [] }, { models: [{ name: 'different:latest' }] },
    { models: [{ name: DEFAULT_MODEL, remote_host: 'https://remote.example' }] },
    { models: [{ name: DEFAULT_MODEL, remote_model: 'remote-model' }] },
  ])('does not claim readiness for unavailable or remote-backed models: %j', async (payload) => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(json(payload));
    const health = await agentHealth(DEFAULT_MODEL, { fetch: fetcher });
    expect(health.ready).toBe(false);
    expect(health.error).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('reports unreachable Ollama without leaking its error', async () => {
    const fetcher = vi.fn<Fetcher>().mockRejectedValue(new Error('SECRET internal provider response'));
    const health = await agentHealth(DEFAULT_MODEL, { fetch: fetcher });
    expect(health.ready).toBe(false);
    expect(health.error).not.toContain('SECRET');
  });

  it('rejects invalid model configuration before fetching', async () => {
    const fetcher = vi.fn<Fetcher>();
    await expect(assertModelAvailable('https://remote/model', { fetch: fetcher })).rejects.toMatchObject({ status: 503 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses sequential local chat calls with schemas, hard token bounds, and a finite timeout', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(chat(observation())).mockResolvedValueOnce(chat(proposal()));
    const result = await runAgents(request(), { callModel: createOllamaCaller(fetcher) });
    expect(result.mapper.weight).toBe(0.6);
    expect(timeout).toHaveBeenCalledWith(MODEL_TIMEOUT_MS);
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).toBe(`${OLLAMA_BASE_URL}/api/chat`);
      expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      const body = JSON.parse(init?.body as string) as ModelCall;
      expect(body.stream).toBe(false);
      expect(body.format.type).toBe('object');
      expect(body.options.num_predict).toBe(400);
    }
  });

  it.each([404, 429, 503, 500])('sanitizes provider HTTP %s and never retries', async (status) => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(new Response('SECRET full provider error', { status }));
    await expect(runAgents(request(), { callModel: createOllamaCaller(fetcher) })).rejects.toMatchObject({ status: status === 500 ? 502 : 503 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    { done: true, message: { role: 'assistant', content: 'not JSON' } },
    { done: false, message: { role: 'assistant', content: '{}' } },
    { done: true, done_reason: 'length', message: { role: 'assistant', content: '{}' } },
    { done: true, message: { role: 'user', content: '{}' } },
    { done: true, message: { role: 'assistant', content: '{}', tool_calls: [{ function: 'shell' }] } },
    { done: true, message: { role: 'assistant', content: 'x'.repeat(16_001) } },
  ])('rejects malformed, truncated, or tool-based chat output', async (payload) => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(json(payload));
    await expect(runAgents(request(), { callModel: createOllamaCaller(fetcher) })).rejects.toMatchObject({ status: 502 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('bounds the complete upstream response before parsing it', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(new Response('x'.repeat(128 * 1024 + 1)));
    await expect(runAgents(request(), { callModel: createOllamaCaller(fetcher) })).rejects.toMatchObject({ status: 502 });
  });

  it('cancels in-flight fetches on client disconnect', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<Fetcher>().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }));
    const pending = runAgents(request(), { callModel: createOllamaCaller(fetcher), signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ status: 503, code: 'request_cancelled' });
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('fails timed-out generation without retrying or constructing fallback reasoning', async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    const fetcher = vi.fn<Fetcher>().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
    }));
    const pending = runAgents(request(), { callModel: createOllamaCaller(fetcher) });
    deadline.abort();
    await expect(pending).rejects.toMatchObject({ status: 503, code: 'model_timeout' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

class TestResponse extends EventEmitter {
  statusCode = 0;
  headers: Record<string, string> = {};
  writableEnded = false;
  destroyed = false;
  body = '';
  writeHead(status: number, headers: Record<string, string>) {
    this.statusCode = status;
    this.headers = headers;
  }
  end(body: string) {
    this.body = body;
    this.writableEnded = true;
    this.emit('close');
  }
}
function httpRequest(options: { method?: string; url?: string; headers?: Record<string, string> } = {}) {
  return Object.assign(new PassThrough(), {
    method: options.method ?? 'POST', url: options.url ?? '/api/agents',
    headers: { host: 'localhost:8787', 'content-type': 'application/json', ...options.headers },
  });
}
async function invoke(handler: ReturnType<typeof createRequestHandler>, options: Parameters<typeof httpRequest>[0] = {}, body = JSON.stringify(request())) {
  const incoming = httpRequest(options);
  const response = new TestResponse();
  const pending = handler(incoming, response);
  incoming.end(body);
  await pending;
  return response;
}

describe('HTTP handler security and resource limits (no listening sockets)', () => {
  it.each(['localhost', 'localhost:8787', '127.0.0.1:5173', '[::1]:8787'])('accepts loopback Host %s', (host) => {
    expect(isLoopbackHost(host)).toBe(true);
  });
  it.each(['evil.example', 'localhost.evil.example', '127.0.0.1.evil.example', '0.0.0.0', 'localhost:0', 'localhost:65536', 'user@localhost', 'localhost,evil.example', ''])('blocks Host %s', (host) => {
    expect(isLoopbackHost(host)).toBe(false);
  });
  it.each(['https://evil.example', 'null', 'file://localhost', 'http://user@localhost', 'http://localhost/path'])('blocks Origin %s', (origin) => {
    expect(isLoopbackOrigin(origin)).toBe(false);
  });
  it('accepts local frontend origins and requests without Origin', () => {
    expect(isLoopbackOrigin('http://localhost:5173')).toBe(true);
    expect(isLoopbackOrigin('http://127.0.0.1:5173')).toBe(true);
    expect(isLoopbackOrigin(undefined)).toBe(true);
  });

  it.each([
    [{ headers: { host: 'evil.example' } }, 403],
    [{ headers: { origin: 'https://evil.example' } }, 403],
    [{ headers: { 'sec-fetch-site': 'cross-site' } }, 403],
    [{ headers: { 'content-type': 'text/plain' } }, 415],
    [{ headers: { 'content-encoding': 'gzip' } }, 415],
    [{ method: 'GET' }, 405], [{ method: 'OPTIONS' }, 405], [{ url: '/unknown' }, 404],
    [{ headers: { 'content-length': String(MAX_BODY_BYTES + 1) } }, 413],
  ] as const)('rejects unsafe HTTP request %j before provider calls', async (options, status) => {
    const fetcher = vi.fn<Fetcher>();
    const response = await invoke(createRequestHandler({ fetch: fetcher }), options);
    expect(response.statusCode).toBe(status);
    expect(response.headers).not.toHaveProperty('Access-Control-Allow-Origin');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('enforces the byte limit even without Content-Length', async () => {
    const fetcher = vi.fn<Fetcher>();
    const response = await invoke(createRequestHandler({ fetch: fetcher }), {}, 'x'.repeat(MAX_BODY_BYTES + 1));
    expect(response.statusCode).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON without contacting Ollama', async () => {
    const fetcher = vi.fn<Fetcher>();
    expect((await invoke(createRequestHandler({ fetch: fetcher }), {}, '{')).statusCode).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('returns the exact health contract when a model is not available', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(json({ models: [] }));
    const response = await invoke(createRequestHandler({ fetch: fetcher }), { method: 'GET', url: '/api/agents/health' }, '');
    expect(response.statusCode).toBe(503);
    expect(JSON.parse(response.body)).toMatchObject({ ready: false, model: DEFAULT_MODEL, error: expect.any(String) });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('returns the real two-model result with no synthetic fallback', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(tags())
      .mockResolvedValueOnce(chat(observation())).mockResolvedValueOnce(chat(proposal()));
    const response = await invoke(createRequestHandler({ fetch: fetcher }));
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ model: DEFAULT_MODEL, observer: observation(), mapper: proposal() });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('does not send generation requests when the configured model is absent', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValueOnce(json({ models: [] }));
    const response = await invoke(createRequestHandler({ fetch: fetcher }));
    expect(response.statusCode).toBe(503);
    expect(JSON.parse(response.body)).not.toHaveProperty('observer');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rejects concurrent agent work, cancels on disconnect, and releases its slot', async () => {
    let started!: () => void;
    const providerStarted = new Promise<void>((resolve) => { started = resolve; });
    const fetcher = vi.fn<Fetcher>().mockImplementationOnce(async (_url, init) => {
      started();
      return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('disconnected')), { once: true }));
    });
    const handler = createRequestHandler({ fetch: fetcher });
    const incoming = httpRequest();
    const response = new TestResponse();
    const first = handler(incoming, response);
    incoming.end(JSON.stringify(request()));
    await providerStarted;
    expect((await invoke(handler)).statusCode).toBe(503);
    expect(fetcher).toHaveBeenCalledTimes(1);
    response.destroyed = true;
    response.emit('close');
    await first;
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    fetcher.mockResolvedValueOnce(tags()).mockResolvedValueOnce(chat(observation())).mockResolvedValueOnce(chat(proposal()));
    expect((await invoke(handler)).statusCode).toBe(200);
  });
});
