import { useState } from 'react';
import type { ReactNode } from 'react';
import { useSession } from './session/useSession';
import { MusicMap, SensoryMap, StateMap } from './components/Maps';
import { SwipeCard } from './components/SwipeCard';
import { LatentMap, MappingBars, MappingMatrix } from './components/MappingLab';
import { SensorStreams } from './components/SensorStreams';
import { AgentChat } from './components/AgentChat';
import { MUSIC_NODES } from './maps/musicMap';
import { RULE_MODEL } from './agent/ruleAgents';
import { SettingIcons } from './components/SettingIcons';
import { FAMILY_COLOR } from './maps/pca';
import type { Goal, ScoredAction } from './agent/types';
import { settingDescription } from './agent/perception';

const GOAL_LABEL: Record<Goal, string> = { focus: 'Focus', energize: 'Energize', relax: 'Relax', explore: 'Explore' };

function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

function Icon({ name }: { name: 'shuffle' | 'pause' | 'play' | 'stop' | 'volume' }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'shuffle' && <><path d="M3 6h3c4 0 8 12 12 12h3M3 18h3c1.8 0 3.6-2.4 5.4-5.2M14 8.8C15.4 7.1 16.7 6 18 6h3" /><path d="m18 3 3 3-3 3m0 6 3 3-3 3" /></>}
      {name === 'pause' && <><path d="M8 5v14M16 5v14" strokeWidth="3" /></>}
      {name === 'play' && <path d="m8 5 11 7-11 7V5Z" fill="currentColor" stroke="none" />}
      {name === 'stop' && <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />}
      {name === 'volume' && <><path d="m11 5-6 4H2v6h3l6 4V5Z" /><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" /></>}
    </svg>
  );
}

function RandomizePosition({ onRandomize, disabled = false, startsSession = false }: { onRandomize: () => void; disabled?: boolean; startsSession?: boolean }) {
  const label = startsSession ? 'Randomize all simulated sensors and start listening' : 'Randomize all simulated sensors';
  return (
    <button className="icon-button randomize" onClick={onRandomize} disabled={disabled} aria-label={label} title={label}>
      <Icon name="shuffle" />
    </button>
  );
}

function candidateRow(s: ScoredAction, selectedId: string | null): ReactNode {
  const a = s.action;
  return (
    <div key={a.id} className={`cand ${a.id === selectedId ? 'cand--sel' : ''}`}>
      <div className="cand__top">
        <span className="cand__style">{a.genre}</span>
        <span className="cand__meta">{a.family} · {a.style} · planned {a.bpm} BPM · {a.key} · intensity {a.intensity.toFixed(2)}</span>
      </div>
      <p className="cand__rationale">{a.rationale}</p>
      <div className="cand__scores">
        <span>map {a.mapWeight.toFixed(2)}</span>
        <span>critic {a.predictedReward.toFixed(2)}</span>
        <span>expected {s.expected.toFixed(2)}</span>
        <span>explore +{s.exploration.toFixed(2)}</span>
        <span>transition −{s.transitionCost.toFixed(2)}</span>
        <strong>score {s.score.toFixed(2)}</strong>
      </div>
    </div>
  );
}

export default function App() {
  const { ui, start, stop, sendFeedback, switchTrack, togglePause, setVolume, randomizePosition, clearMemory, setGoal, setTargetCadence, enableBrowserAgents, undoMapChange } = useSession();
  const [page, setPage] = useState<'listen' | 'agent' | 'maps'>('listen');
  const snap = ui.snapshot;
  const sel = ui.selected;
  const selScored = ui.scored.find((s) => s.action.id === sel?.id) ?? null;
  const lastEvent = ui.events[ui.events.length - 1];
  const agentDot = ui.active && (lastEvent?.kind === 'mapping' || lastEvent?.kind === 'reward' || lastEvent?.kind === 'decision');

  // Starting a session also randomizes every sensor, so Maps has a working welcome control.
  const randomizeFromMaps = () => {
    if (ui.active) randomizePosition();
    else void start();
  };

  return (
    <div className={`app app--${page}`}>
      <header className="hero">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true"><i /><i /><i /><i /></span>
          <h1>Resonance</h1>
        </div>
        <span className="mode-label" title={ui.agentModel || ui.agentError}>{ui.agentPending ? 'Agents analyzing' : !ui.agentModel ? 'Connecting' : ui.agentModel === RULE_MODEL ? 'Rule agents' : ui.browserLlm.status === 'ready' ? 'In-browser LLM' : 'LLM agents'}</span>
        <nav className="tabs" aria-label="Pages">
          {(['listen', 'agent', 'maps'] as const).map((tab) => (
            <button key={tab} className={`tab ${page === tab ? 'tab--on' : ''}`} onClick={() => setPage(tab)} aria-current={page === tab ? 'page' : undefined}>
              {tab === 'listen' ? 'Listen' : tab === 'agent' ? 'Agent' : 'Maps'}
              {tab === 'agent' && agentDot && page !== 'agent' && <i className="dot" aria-label="new background update" />}
            </button>
          ))}
        </nav>
      </header>

      <main>
        {ui.error && <div className="banner banner--err" role="alert">{ui.error}</div>}

        {page === 'listen' ? (
          !ui.active ? (
            <section className="setup">
              <div className="setup__wave" aria-hidden="true">{Array.from({ length: 19 }, (_, i) => <i key={i} style={{ height: `${12 + (1 - Math.abs(i - 9) / 9) * 64 + (i % 3) * 9}px` }} />)}</div>
              <h2>Your state.</h2>
              <StateMap goal={ui.goal} snapshot={null} active={false} onSelect={setGoal} />
              {ui.goal === 'energize' && (
                <label className="field">
                  Target cadence <span className="sr-only">in steps per minute</span>
                  <input type="number" min={80} max={160} value={ui.targetCadence} onChange={(e) => setTargetCadence(Number(e.target.value) || 118)} />
                </label>
              )}
              <button className="primary" disabled={ui.starting} onClick={() => void start()}>
                <Icon name="play" />{ui.starting ? 'Starting…' : 'Start listening'}
              </button>
            </section>
          ) : (
            <div className="player">
              {snap && (
                <section className="setting" aria-label="Current simulated setting">
                  <span className="setting__label">Simulated setting</span>
                  <div className="setting__row">
                    <SettingIcons activity={snap.activity} noiseBand={snap.noiseBand} locationLabel={snap.locationLabel} />
                    <RandomizePosition onRandomize={randomizePosition} />
                  </div>
                  <p className="setting__description">{settingDescription(snap)}</p>
                  <p className="setting__metrics">
                    <span>{snap.timeOfDay}</span>
                    {snap.speedMps !== undefined && <span>{(snap.speedMps * 3.6).toFixed(1)} km/h</span>}
                    {snap.heartRateBpm !== undefined && <span>{Math.round(snap.heartRateBpm)} bpm heart rate</span>}
                  </p>
                </section>
              )}
              <section className="state-strip" aria-label="Desired state">
                <div className="state-pills">
                  {(Object.keys(GOAL_LABEL) as Goal[]).map((g) => (
                    <button key={g} className={`state-pill ${ui.goal === g ? 'state-pill--on' : ''}`} onClick={() => setGoal(g)} aria-pressed={ui.goal === g}>{GOAL_LABEL[g]}</button>
                  ))}
                </div>
              </section>
              <section className="listen" aria-label="Music player">
                {sel && selScored ? (
                  <SwipeCard
                    key={sel.id}
                    action={sel}
                    scored={selScored}
                    goal={ui.goal}
                    playback={ui.playback}
                    feedbackGiven={ui.feedbackGiven}
                    paused={ui.paused}
                    onLike={() => sendFeedback('like')}
                    onDislike={() => sendFeedback('dislike')}
                    onSwitch={switchTrack}
                  />
                ) : <div className="player-loading" role="status">Loading</div>}
                <div className="session-bar">
                  <button className="icon-button transport" onClick={togglePause} aria-label={ui.paused ? 'Resume' : 'Pause'} title={ui.paused ? 'Resume' : 'Pause'}><Icon name={ui.paused ? 'play' : 'pause'} /></button>
                  <label className="vol">
                    <Icon name="volume" /><span className="sr-only">Volume</span>
                    <input type="range" min={0} max={1} step={0.05} value={ui.volume} onChange={(e) => setVolume(Number(e.target.value))} />
                  </label>
                  <button className="icon-button stop" onClick={stop} aria-label="Stop" title="Stop session"><Icon name="stop" /></button>
                </div>
                <div className="sr-only" role="status">{ui.notice}</div>
              </section>
            </div>
          )
        ) : page === 'agent' ? (
          !ui.active ? (
            <section className="empty">
              <span className="empty__signal" aria-hidden="true" />
              <h2>Quiet for now.</h2>
              <button className="ghost" onClick={() => setPage('listen')}>Go to Listen</button>
            </section>
          ) : (
            <div className="agent-page">
              <AgentChat messages={ui.agentLog} selection={ui.selection?.summary} model={ui.agentModel} pending={ui.agentPending} error={ui.agentError} browserLlm={ui.browserLlm} onEnableBrowserLlm={enableBrowserAgents} onUndo={undoMapChange} />

              <details className="disclosure">
                <summary>Sensors &amp; playback <span>{snap ? `${snap.activity} · ${snap.noiseBand}` : 'idle'}</span></summary>
                <div className="disclosure__body">
                  <SensorStreams feed={ui.feed} />
                  <div className="output-meter"><span>Audio output</span><meter min={0} max={1} value={Math.min(1, Math.max(0, ui.level))} aria-label="Audio output level" /><output>{ui.level.toFixed(3)}</output></div>
                  <p className="muted">{ui.playback.message || 'Ready'}</p>
                  {ui.playback.track && <p className="mono">{ui.playback.track.id}</p>}
                  {ui.notice && <p className="fine">{ui.notice}</p>}
                  {snap && <>
                    <div className="chips"><span className="chip">{snap.activity}</span><span className="chip">{snap.noiseBand}</span><span className="chip">{snap.locationLabel ?? '—'}</span><span className="chip">{snap.timeOfDay}</span></div>
                    <div className="metrics">
                      <div><span>Context</span><strong className="mono">{ui.context || '—'}</strong></div>
                      <div><span>Sensor time</span><strong>{snap.simulatedTimestamp !== undefined ? new Date(snap.simulatedTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}</strong></div>
                    </div>
                  </>}
                  {ui.belief && <div className="belief">
                    <div className="chips">{ui.belief.contexts.map((c) => <span key={c.label} className="chip">{c.label} <em>{pct(c.weight)}</em></span>)}</div>
                    <div className="meter"><span>Energy</span><div className="meter__track"><i style={{ width: pct(ui.belief.energy) }} /></div><strong>{ui.belief.energy.toFixed(2)}</strong></div>
                    <div className="meter"><span>Uncertainty</span><div className="meter__track"><i style={{ width: pct(ui.belief.uncertainty) }} /></div><strong>{ui.belief.uncertainty.toFixed(2)}</strong></div>
                    <p className="fine">{ui.belief.rationale}</p>
                  </div>}
                </div>
              </details>

              <details className="disclosure">
                <summary>Decision detail <span>{ui.scored.length} candidates</span></summary>
                <div className="disclosure__body">
                  {ui.selection && <p className="muted">{ui.selection.reason}</p>}
                  <div className="cands">{ui.scored.map((s) => candidateRow(s, sel?.id ?? null))}</div>
                  {ui.lastOutcome && <div className="outcome"><span>{ui.lastOutcome.feedback ?? 'No rating'}</span><strong>{ui.lastOutcome.reward !== undefined ? `Reward ${ui.lastOutcome.reward.toFixed(2)}` : 'Not evaluated'}</strong><span className="fine">{ui.lastNote}</span></div>}
                  <ol className="timeline">
                    {[...ui.events].reverse().slice(0, 14).map((e, i) => <li key={`${e.t}-${i}`}><span className="timeline__t">{new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span><span className={`timeline__k timeline__k--${e.kind}`}>{e.kind}</span><span>{e.text}</span></li>)}
                  </ol>
                  <div className="controls"><button className="ghost" onClick={clearMemory}>Clear learned memory</button><button className="icon-button stop" onClick={stop} aria-label="Stop session" title="Stop session"><Icon name="stop" /></button></div>
                </div>
              </details>
            </div>
          )
        ) : (
          <div className="maps-page">
            <div className="page-heading"><h2>Sensory → state → music</h2><RandomizePosition onRandomize={randomizeFromMaps} disabled={ui.starting} startsSession={!ui.active} /></div>
            <section className="card maps-card">
              <div className="maps">
                <div className="mapcell"><h3 className="mapstep">Sensory</h3><SensoryMap snapshot={snap} trail={ui.trail} /></div>
                <div className="mapcell"><h3 className="mapstep">State</h3><StateMap goal={ui.goal} snapshot={snap} active={ui.active} onSelect={setGoal} /></div>
                <div className="mapcell mapcell--wide"><h3 className="mapstep">Music <span>{MUSIC_NODES.length} genres</span></h3><MusicMap goal={ui.goal} stateMap={ui.stateMap} selectedId={sel?.musicId ?? null} /></div>
              </div>
            </section>
            <div className="map-analysis">
              <section className="card">
                <div className="card__head"><h2>Music space</h2><span className="fine">PCA</span></div>
                <LatentMap stateMap={ui.stateMap} goal={ui.goal} selectedId={sel?.musicId ?? null} />
                <div className="legend">
                  {Object.entries({ ...FAMILY_COLOR, rock: FAMILY_COLOR.rock ?? '#d8ff5f' }).map(([f, c]) => <span key={f} className="legend__item"><i style={{ background: c }} />{f}</span>)}
                </div>
              </section>
              <section className="card">
                <div className="card__head"><h2>State × music</h2><span className="fine">{Object.keys(ui.stateMap.cells).length} learned</span></div>
                <MappingMatrix stateMap={ui.stateMap} goal={ui.goal} />
              </section>
            </div>
            <details className="disclosure"><summary>Mapping weights</summary><div className="disclosure__body"><MappingBars stateMap={ui.stateMap} goal={ui.goal} onSelect={setGoal} /></div></details>
          </div>
        )}
      </main>
      <footer className="foot">HeartMuLa recordings · Simulated sensors</footer>
    </div>
  );
}
