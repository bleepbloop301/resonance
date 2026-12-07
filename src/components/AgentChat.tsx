import { useEffect, useRef } from 'react';
import type { AgentMessage } from '../agent/types';
import { RULE_MODEL } from '../agent/ruleAgents';
import type { BrowserLlmState } from '../agent/browserLlm';

interface Props {
  messages: AgentMessage[];
  selection?: string | null;
  model: string;
  pending: number;
  error: string;
  browserLlm: BrowserLlmState;
  onEnableBrowserLlm: () => void;
  onUndo: (changeId: string) => void;
}

const AGENTS = {
  observer: { name: 'Observer', emoji: '👀', job: 'Reads your action, whether you liked or disliked a track.' },
  mapper: { name: 'Mapper', emoji: '🧭', job: 'Updates the map to fit your preference more.' },
} as const;

export function AgentChat({ messages, model, pending, error, browserLlm, onEnableBrowserLlm, onUndo }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const log = ref.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, pending, error]);

  const modelName = !model ? 'connecting…' : model === RULE_MODEL ? 'rules' : model;
  // Observer types first; once its message for this tap is in, the Mapper is the one typing.
  const last = messages[messages.length - 1];
  const typing = pending > 0 ? (last?.from === 'observer' ? 'mapper' : 'observer') : null;

  return (
    <section className="card chat-card" aria-label="Agent group chat">
      <div className="crew">
        {(['observer', 'mapper'] as const).map((who, i) => (
          <div key={who} className={`crew__agent crew__agent--${who} ${typing === who ? 'is-busy' : ''}`}>
            <span className="crew__avatar" aria-hidden="true">{AGENTS[who].emoji}</span>
            <span className="crew__text"><b>{AGENTS[who].name}</b><small>{AGENTS[who].job}</small></span>
            {i === 0 && <span className="crew__arrow" aria-hidden="true">→</span>}
          </div>
        ))}
        <span className="crew__model" title={model}>{modelName}</span>
      </div>

      {model === RULE_MODEL && (
        <div className="llm-offer">
          {browserLlm.status === 'loading' ? (
            <>
              <div className="llm-offer__bar"><i style={{ width: `${Math.round(browserLlm.progress * 100)}%` }} /></div>
              <p className="fine">Loading LLM… {Math.round(browserLlm.progress * 100)}%</p>
            </>
          ) : (
            <>
              <button className="ghost" onClick={onEnableBrowserLlm}>⚡ Use a real LLM (in-browser, ~1 GB once)</button>
              {(browserLlm.status === 'error' || browserLlm.status === 'unsupported') && <p className="agent-error">{browserLlm.text}</p>}
            </>
          )}
        </div>
      )}

      <div className="gc" ref={ref} aria-live="polite">
        {messages.length === 0 && <p className="gc__empty">Tap ❤️ Like or ✕ Not for me and the agents will chat about it here.</p>}
        {messages.map((message, index) => message.from === 'listener' ? (
          <div key={`${message.t}-${index}`} className="gc__event">{message.text}</div>
        ) : (
          <div key={`${message.t}-${index}`} className={`gc__row gc__row--${message.from}`}>
            <span className="gc__avatar" aria-hidden="true">{AGENTS[message.from].emoji}</span>
            <div className="gc__body">
              <span className="gc__name">{AGENTS[message.from].name}</span>
              <p className="gc__bubble">{message.text}</p>
              {message.subject && <span className={`gc__chip ${message.change?.undone ? 'is-undone' : ''}`}>{message.subject}</span>}
              {message.change && !message.change.undone && (
                <button className="gc__undo" onClick={() => onUndo(message.change!.id)}>↩ Take back this map change</button>
              )}
            </div>
          </div>
        ))}
        {typing && (
          <div className={`gc__row gc__row--${typing}`} role="status">
            <span className="gc__avatar" aria-hidden="true">{AGENTS[typing].emoji}</span>
            <div className="gc__body">
              <span className="gc__name">{AGENTS[typing].name}</span>
              <p className="gc__bubble gc__typing" aria-label={`${AGENTS[typing].name} is typing`}><i /><i /><i /></p>
            </div>
          </div>
        )}
        {error && <p className="agent-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
