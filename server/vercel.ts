// Vercel Function entry points (Web-standard Request/Response). Bundled into api/agents/*.js by
// `npm run build:api`; see README "Deploy".
import {
  AgentError, MAX_BODY_BYTES, createHostedCaller, hostedConfig, runAgents, validateRequest,
} from './agents.ts';

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export function health(): Response {
  const config = hostedConfig();
  return config
    ? json(200, { ready: true, model: config.model, mode: 'hosted' })
    : json(503, { ready: false, model: 'rule-based', mode: 'rules', error: 'No hosted model is configured; the browser runs the rule-based Observer and Mapper.' });
}

export async function agents(request: Request): Promise<Response> {
  try {
    if (request.headers.get('sec-fetch-site') === 'cross-site') throw new AgentError(403, 'same_origin_only', 'Cross-site requests are not allowed.');
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) {
      throw new AgentError(415, 'unsupported_media_type', 'Use application/json.');
    }
    const config = hostedConfig();
    if (!config) throw new AgentError(503, 'model_unavailable', 'No hosted model is configured.');
    const raw = await request.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) throw new AgentError(413, 'too_large', 'Request body is too large.');
    let body: unknown;
    try { body = JSON.parse(raw); } catch { throw new AgentError(400, 'invalid_request', 'Invalid JSON.'); }
    const input = validateRequest(body);
    const result = await runAgents(input, { model: config.model, callModel: createHostedCaller(config), signal: request.signal });
    return json(200, result);
  } catch (error) {
    const safe = error instanceof AgentError ? error : new AgentError(502, 'agent_error', 'The agents could not complete this request. No mapping change was accepted.');
    return json(safe.status, { error: safe.message, code: safe.code });
  }
}
