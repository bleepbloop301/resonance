// In-browser LLM for the Observer → Mapper pair (WebLLM + WebGPU). The model downloads once into
// the browser cache; no server, no API key. The prompts, schemas and validators are the exact ones
// the server uses (server/agents.ts), so all three model paths obey the same constraints.
import type { MLCEngineInterface } from '@mlc-ai/web-llm';
import { AgentError, runAgents, type ModelCaller } from '../../server/agents';
import type { AgentRequest, AgentResult } from './model';

export const BROWSER_MODEL = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';
export const BROWSER_MODEL_LABEL = 'Qwen2.5-1.5B (in-browser)';
const AUTOLOAD_KEY = 'resonance.browserLlm';

export type BrowserLlmStatus = 'off' | 'unsupported' | 'loading' | 'ready' | 'error';
export interface BrowserLlmState { status: BrowserLlmStatus; progress: number; text: string }

let engine: Promise<MLCEngineInterface> | null = null;

export function webGpuAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

export function wantsAutoload(): boolean {
  try { return localStorage.getItem(AUTOLOAD_KEY) === '1'; } catch { return false; }
}

export async function loadBrowserLlm(onProgress: (progress: number, text: string) => void): Promise<void> {
  if (!webGpuAvailable()) throw new Error('This browser has no WebGPU, so the in-browser LLM cannot run here.');
  if (!engine) {
    engine = import('@mlc-ai/web-llm').then(({ CreateMLCEngine }) =>
      CreateMLCEngine(BROWSER_MODEL, { initProgressCallback: (r) => onProgress(r.progress, r.text) }));
  }
  try {
    await engine;
    try { localStorage.setItem(AUTOLOAD_KEY, '1'); } catch { /* per-viewer convenience only */ }
  } catch (error) {
    engine = null;
    throw error;
  }
}

const caller: ModelCaller = async (request, signal) => {
  if (!engine) throw new AgentError(503, 'model_unavailable', 'The in-browser model is not loaded.');
  const llm = await engine;
  if (signal?.aborted) throw new AgentError(503, 'request_cancelled', 'Cancelled.');
  const [system, ...rest] = request.messages;
  const out = await llm.chat.completions.create({
    messages: [
      { role: 'system', content: `${system.content}\nReturn exactly one JSON object matching this JSON Schema:\n${JSON.stringify(request.format)}` },
      ...rest.map((m) => ({ role: 'user' as const, content: m.content })),
    ],
    temperature: request.options.temperature,
    max_tokens: request.options.num_predict,
    response_format: { type: 'json_object', schema: JSON.stringify(request.format) },
  });
  const content = out.choices[0]?.message?.content;
  if (!content || out.choices[0]?.finish_reason === 'length') throw new AgentError(502, 'invalid_model_output', 'The in-browser model returned no complete answer.');
  try {
    return JSON.parse(content) as unknown;
  } catch {
    throw new AgentError(502, 'invalid_model_output', 'The in-browser model returned invalid JSON.');
  }
};

export async function runBrowserAgents(request: AgentRequest, signal: AbortSignal): Promise<AgentResult> {
  const result = await runAgents(request, { model: BROWSER_MODEL, callModel: caller, signal });
  return { ...result, model: BROWSER_MODEL_LABEL };
}
