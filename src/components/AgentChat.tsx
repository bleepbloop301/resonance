import { useEffect, useRef } from 'react';
import type { AgentMessage, AgentSpeaker } from '../agent/types';
import { RULE_MODEL } from '../agent/ruleAgents';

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
}

export function AgentChat({ messages, selection, model, pending, error }: Props) {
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
      <p className="fine chat-model">{!model ? 'Connecting the agents…' : model === RULE_MODEL ? 'Rule-based Observer → Mapper (no LLM configured) · two sequential agents' : `${model} · LLM · two sequential agent calls`}</p>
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
