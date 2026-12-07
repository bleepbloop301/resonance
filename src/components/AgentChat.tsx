import { useEffect, useRef } from 'react';
import type { AgentMessage, AgentSpeaker } from '../agent/types';
import { RULE_MODEL } from '../agent/ruleAgents';
import type { BrowserLlmState } from '../agent/browserLlm';

const NAME: Record<AgentSpeaker, string> = {
  observer: 'Observer',
  mapper: 'Mapper',
  listener: 'You',
};

interface Props {
  messages: AgentMessage[];
  selection?: string | null;
  model: string;
  pending: number;
  error: string;
  browserLlm: BrowserLlmState;
  onEnableBrowserLlm: () => void;
}

function AgentCard({ who, role, model, busy, last }: { who: 'observer' | 'mapper'; role: string; model: string; busy: boolean; last?: string }) {
  return (
    <div className={`agent-card agent-card--${who} ${busy ? 'is-busy' : ''}`}>
      <div className="agent-card__top">
        <span className="agent-card__avatar" aria-hidden="true">
          {who === 'observer'
            ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" /><circle className="agent-card__pupil" cx="12" cy="12" r="2.8" /></svg>
            : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="6" cy="7" r="2.2" /><circle cx="18" cy="7" r="2.2" /><circle cx="12" cy="18" r="2.2" /><path className="agent-card__edge" d="M7.7 8.6 10.5 16M16.3 8.6 13.5 16M8.2 7h7.6" /></svg>}
        </span>
        <div>
          <h3>{NAME[who]}</h3>
          <p className="agent-card__model">{model}</p>
        </div>
        <span className="agent-card__state">{busy ? 'thinking' : 'idle'}</span>
      </div>
      <p className="agent-card__role">{role}</p>
      {last && <p className="agent-card__last">{last}</p>}
    </div>
  );
}

export function AgentChat({ messages, selection, model, pending, error, browserLlm, onEnableBrowserLlm }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const log = ref.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, pending, error]);

  return (
    <section className="card chat-card" aria-label="Agent conversation">
      <div className="card__head">
        <h2>Agents</h2>
        <span className="fine">Observer ↔ Mapper</span>
      </div>
      <div className="agent-cards">
        <AgentCard who="observer" model={model || 'connecting…'} busy={pending > 0} role="Reads your tap, the desired state and the simulated context, then reports a signal and how confident it is." last={[...messages].reverse().find((m) => m.from === 'observer')?.text.split('. ')[0]} />
        <span className="agent-cards__arrow" aria-hidden="true">→</span>
        <AgentCard who="mapper" model={model || 'connecting…'} busy={pending > 0} role="Reads only the Observer's report and proposes one bounded change to the state → genre weight." last={[...messages].reverse().find((m) => m.from === 'mapper')?.text.split('. ')[0]} />
      </div>
      {model === RULE_MODEL && (
        <div className="llm-offer">
          {browserLlm.status === 'loading' ? (
            <>
              <p>Loading Qwen2.5-1.5B into this browser… {Math.round(browserLlm.progress * 100)}%</p>
              <div className="llm-offer__bar"><i style={{ width: `${Math.round(browserLlm.progress * 100)}%` }} /></div>
              <p className="fine">{browserLlm.text}</p>
            </>
          ) : (
            <>
              <p>The agents are running on rules. Run them on a real LLM <strong>inside this browser</strong>: free, private, no server. It downloads about 1 GB once (WebGPU, desktop Chrome or Edge).</p>
              <button className="ghost" onClick={onEnableBrowserLlm}>Run LLM agents in this browser</button>
              {(browserLlm.status === 'error' || browserLlm.status === 'unsupported') && <p className="agent-error">{browserLlm.text}</p>}
            </>
          )}
        </div>
      )}
      <div className="agent-chat" ref={ref} aria-live="polite">
        {messages.length === 0 && <p className="muted">Like, pass, or switch a song. The observer will analyze your action; the mapper will read that report and decide whether to change its state → genre weight.</p>}
        {messages.map((message, index) => (
          <div key={`${message.t}-${index}`} className={`chat-msg chat-msg--${message.from}`}>
            <span className="chat-msg__from">{NAME[message.from]}{message.model ? ` · ${message.model}` : ''}</span>
            {message.subject && <span className="chat-msg__subject">{message.subject}</span>}
            <p className="chat-msg__text">{message.text}</p>
          </div>
        ))}
        {pending > 0 && <p className="muted" role="status">The agents are analyzing{pending > 1 ? ` · ${pending} interactions pending` : '…'} Playback controls stay available.</p>}
        {error && <p className="agent-error" role="alert">{error}</p>}
      </div>
      {selection && (
        <p className="chat-selection">
          <span>Selection</span>
          {selection}
        </p>
      )}
    </section>
  );
}
