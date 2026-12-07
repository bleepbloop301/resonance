import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentError, DEFAULT_MODEL, MAX_BODY_BYTES, agentHealth, assertModelAvailable,
  createOllamaCaller, runAgents, validateRequest,
} from './agents.ts';

const HOST = '127.0.0.1';
const PORT = 8787;

export function isLoopbackHost(value) {
  if (typeof value !== 'string') return false;
  const match = /^(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?$/i.exec(value);
  return Boolean(match && (!match[2] || (Number(match[2]) > 0 && Number(match[2]) <= 65535)));
}

export function isLoopbackOrigin(value) {
  if (value === undefined) return true; // Same-origin CLI and proxy requests need not send Origin.
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && isLoopbackHost(url.host) &&
      !url.username && !url.password && url.origin === value;
  } catch {
    return false;
  }
}

function sendJson(response, status, payload) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(status >= 400 ? { Connection: 'close' } : {}),
  });
  response.end(JSON.stringify(payload));
}

function readBody(request, signal) {
  const declaredSize = request.headers['content-length'];
  if (declaredSize !== undefined && (!/^\d+$/.test(declaredSize) || Number(declaredSize) > MAX_BODY_BYTES)) {
    throw new AgentError(413, 'body_too_large', 'Request body must be smaller than 32 KB.');
  }
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    const timeout = setTimeout(() => fail(new AgentError(408, 'body_timeout', 'Request body timed out.')), 10_000);
    timeout.unref();
    function cleanup() {
      clearTimeout(timeout);
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('error', onError);
      signal.removeEventListener('abort', onAbort);
    }
    function fail(error) {
      cleanup();
      request.pause();
      rejectBody(error);
    }
    function onData(chunk) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_BODY_BYTES) {
        fail(new AgentError(413, 'body_too_large', 'Request body must be smaller than 32 KB.'));
        return;
      }
      chunks.push(buffer);
    }
    function onEnd() {
      cleanup();
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        rejectBody(new AgentError(400, 'invalid_json', 'Request body must contain valid JSON.'));
      }
    }
    function onError() {
      fail(new AgentError(400, 'body_error', 'Could not read the request body.'));
    }
    function onAbort() {
      fail(new AgentError(503, 'request_cancelled', 'The local agent request was cancelled.'));
    }
    request.on('data', onData);
    request.once('end', onEnd);
    request.once('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

// Exported for socket-free HTTP tests. Only one generation can occupy Ollama at a time.
export function createRequestHandler({ model = process.env.OLLAMA_MODEL ?? DEFAULT_MODEL, fetch: fetcher = globalThis.fetch } = {}) {
  const callModel = createOllamaCaller(fetcher);
  let activeAgents = 0;
  let activeHealth = 0;
  return async function handleRequest(request, response) {
    const controller = new AbortController();
    const onDisconnect = () => {
      if (!response.writableEnded) controller.abort();
    };
    request.once('aborted', onDisconnect);
    response.once('close', onDisconnect);
    let slot;
    try {
      if (!isLoopbackHost(request.headers.host) || !isLoopbackOrigin(request.headers.origin) ||
          request.headers['sec-fetch-site'] === 'cross-site') {
        throw new AgentError(403, 'loopback_only', 'Only loopback Host and Origin are allowed.');
      }
      const health = request.url === '/api/agents/health';
      const agents = request.url === '/api/agents';
      if (!health && !agents) throw new AgentError(404, 'not_found', 'Endpoint not found.');
      if ((health && request.method !== 'GET') || (agents && request.method !== 'POST')) {
        throw new AgentError(405, 'method_not_allowed', 'Method not allowed for this endpoint.');
      }
      if (health) {
        if (activeHealth >= 2) throw new AgentError(503, 'busy', 'Local agent health checks are busy. Try again shortly.');
        activeHealth += 1;
        slot = 'health';
        const result = await agentHealth(model, { fetch: fetcher, signal: controller.signal });
        sendJson(response, result.ready ? 200 : 503, result);
        return;
      }
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? '') ||
          (request.headers['content-encoding'] && request.headers['content-encoding'] !== 'identity')) {
        throw new AgentError(415, 'unsupported_media_type', 'Use application/json with an uncompressed UTF-8 request body.');
      }
      if (activeAgents >= 1) throw new AgentError(503, 'busy', 'The local agents are busy. Try again after the current request finishes.');
      activeAgents += 1;
      slot = 'agents';
      const input = validateRequest(await readBody(request, controller.signal));
      // Checking tags never downloads a model and excludes cloud-backed model entries.
      await assertModelAvailable(model, { fetch: fetcher, signal: controller.signal });
      const result = await runAgents(input, { model, callModel, signal: controller.signal });
      sendJson(response, 200, result);
    } catch (error) {
      const safeError = error instanceof AgentError ? error :
        new AgentError(502, 'agent_error', 'The local agents could not complete this request. No mapping change was accepted.');
      sendJson(response, safeError.status, { error: safeError.message, code: safeError.code });
    } finally {
      if (slot === 'agents') activeAgents -= 1;
      if (slot === 'health') activeHealth -= 1;
      request.off('aborted', onDisconnect);
      response.off('close', onDisconnect);
    }
  };
}

export function createAgentServer(options) {
  const server = createServer({ maxHeaderSize: 8 * 1024 }, createRequestHandler(options));
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 100;
  server.maxConnections = 64;
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createAgentServer();
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? 'Local agent port 8787 is already in use.' : 'Could not start the local agent API.');
    process.exitCode = 1;
  });
  server.listen(PORT, HOST, () => console.log(`Local agent API listening on http://${HOST}:${PORT}`));
  const stop = () => {
    server.close();
    // Socket close cancels any in-flight Ollama work through each request's AbortController.
    server.closeAllConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
