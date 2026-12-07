import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from '../audio/engine';
import type { PlaybackInfo } from '../audio/library';
import { SensorHub } from '../sensors/hub';
import { contextKey, recordReward } from '../agent/policy';
import { planAndScore } from '../agent/planner';
import type { SelectionReport } from '../agent/selection';
import { computeReward } from '../agent/reward';
import { heuristicBelief } from '../agent/perception';
import { agentHealth, applyAgentMapping, labelMapperReason, requestAgents, type AgentRequest, type AgentResult } from '../agent/model';
import { RULE_MODEL, runRuleAgents } from '../agent/ruleAgents';
import { BROWSER_MODEL_LABEL, loadBrowserLlm, runBrowserAgents, wantsAutoload, webGpuAvailable, type BrowserLlmState } from '../agent/browserLlm';
import type { Action, AgentMessage, BanditState, Belief, FeedbackKind, Goal, Outcome, ScoredAction, SensorSnapshot, StateMusicMap, TimelineEvent } from '../agent/types';
import { NODE_BY_ID, mapWeight } from '../maps/musicMap';
import { sensoryPoint, type SensoryPoint } from '../maps/sensory';
import { boundOutcomes, clearState, loadState, saveState } from '../storage/store';

const MAX_EVENTS = 80;
const MAX_MESSAGES = 60;
const GOAL_NAME: Record<Goal, string> = { focus: 'Focus', energize: 'Energize', relax: 'Relax', explore: 'Explore' };

export interface SessionUI {
  active: boolean;
  starting: boolean;
  goal: Goal;
  targetCadence: number;
  feed: SensorSnapshot[];
  snapshot: SensorSnapshot | null;
  belief: Belief | null;
  context: string;
  scored: ScoredAction[];
  selection: SelectionReport | null;
  selected: Action | null;
  phase: 'idle' | 'playing';
  feedbackGiven: boolean;
  lastOutcome: Outcome | null;
  lastNote: string;
  notice: string;
  events: TimelineEvent[];
  agentLog: AgentMessage[];
  agentModel: string;
  browserLlm: BrowserLlmState;
  agentReady: boolean;
  agentPending: number;
  agentError: string;
  memory: BanditState;
  stateMap: StateMusicMap;
  trail: SensoryPoint[];
  level: number;
  playback: PlaybackInfo;
  paused: boolean;
  volume: number;
  error: string;
  sessions: number;
}

const INITIAL: SessionUI = {
  active: false,
  starting: false,
  goal: 'focus',
  targetCadence: 118,
  feed: [],
  snapshot: null,
  belief: null,
  context: '',
  scored: [],
  selection: null,
  selected: null,
  phase: 'idle',
  feedbackGiven: false,
  lastOutcome: null,
  lastNote: '',
  notice: '',
  events: [],
  agentLog: [],
  agentModel: '',
  browserLlm: { status: 'off', progress: 0, text: '' },
  agentReady: false,
  agentPending: 0,
  agentError: '',
  memory: { cells: {} },
  stateMap: { cells: {} },
  trail: [],
  level: 0,
  playback: { source: 'idle', track: null, elapsed: 0, message: '' },
  paused: false,
  volume: 0.85,
  error: '',
  sessions: 0,
};

function event(kind: TimelineEvent['kind'], text: string): TimelineEvent {
  return { t: Date.now(), kind, text };
}

export function useSession() {
  const stored = useRef(loadState());
  const [ui, setUi] = useState<SessionUI>({
    ...INITIAL,
    memory: stored.current.bandit,
    stateMap: stored.current.map,
    sessions: stored.current.sessions,
  });

  const hubRef = useRef<SensorHub | null>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const agentEpoch = useRef(0);
  const agentQueue = useRef(Promise.resolve());
  const agentAbort = useRef<AbortController | null>(null);
  const agentMode = useRef<'llm' | 'browser' | 'rules'>('rules');
  const agentPending = useRef(0);
  const run = useRef({
    active: false,
    goal: 'focus' as Goal,
    targetCadence: 118,
    seed: 1,
    planIndex: 0,
    memory: stored.current.bandit,
    stateMap: stored.current.map,
    outcomes: stored.current.outcomes,
    blockedTrackIds: stored.current.blockedTrackIds,
    events: [] as TimelineEvent[],
    agentLog: [] as AgentMessage[],
    selected: null as Action | null,
    recentMusicIds: [] as string[],
    before: null as SensorSnapshot | null,
    actionGoal: 'focus' as Goal,
    feedbackGiven: false,
    sessions: stored.current.sessions,
  });

  const pushEvent = (kind: TimelineEvent['kind'], text: string) => {
    run.current.events = [...run.current.events.slice(-(MAX_EVENTS - 1)), event(kind, text)];
  };

  const report = (from: AgentMessage['from'], text: string, metadata: Pick<AgentMessage, 'model' | 'subject' | 'change'> = {}) => {
    run.current.agentLog = [...run.current.agentLog.slice(-(MAX_MESSAGES - 1)), { t: Date.now(), from, text, ...metadata }];
    setUi((p) => ({ ...p, agentLog: run.current.agentLog }));
  };

  const save = useCallback(() => {
    saveState({
      version: 1,
      outcomes: boundOutcomes(run.current.outcomes),
      blockedTrackIds: run.current.blockedTrackIds,
      bandit: run.current.memory,
      map: run.current.stateMap,
      preferences: stored.current.preferences,
      sessions: run.current.sessions,
    });
  }, []);

  const cancelAgentWork = useCallback(() => {
    agentEpoch.current += 1;
    agentAbort.current?.abort();
    agentAbort.current = null;
    agentQueue.current = Promise.resolve();
    agentPending.current = 0;
    setUi((p) => ({ ...p, agentPending: 0, agentError: '' }));
  }, []);

  const analyzeTap = useCallback((kind: AgentRequest['kind'], action: Action, goal: Goal, snapshot: SensorSnapshot, alreadyRated: boolean, outcome?: Outcome) => {
    const epoch = agentEpoch.current;
    const history = run.current.outcomes.filter((item) => item !== outcome && item.feedback !== undefined);
    const related = history.filter((item) => item.goal === goal && item.musicId === action.musicId).slice(-12);
    const recent = history.slice(-12);
    const evidence = [...new Set([...related, ...recent])].sort((a, b) => a.timestamp - b.timestamp);
    const input: Omit<AgentRequest, 'mapping'> = {
      kind, goal, musicId: action.musicId, genre: action.genre, alreadyRated,
      context: { activity: snapshot.activity, noiseBand: snapshot.noiseBand, timeOfDay: snapshot.timeOfDay, simulated: true },
      history: evidence.map((item) => ({
        goal: item.goal, musicId: item.musicId ?? item.actionId.replace(/^p\d+-/, ''), feedback: item.feedback,
        activity: (item.after ?? item.before).activity, noiseBand: (item.after ?? item.before).noiseBand,
      })).filter((item) => !!NODE_BY_ID[item.musicId]),
    };
    agentPending.current += 1;
    setUi((p) => ({ ...p, agentPending: agentPending.current, agentError: '' }));
    agentQueue.current = agentQueue.current.then(async () => {
      if (epoch !== agentEpoch.current || !run.current.active) return;
      const controller = new AbortController();
      agentAbort.current = controller;
      const prior = mapWeight(run.current.stateMap, goal, NODE_BY_ID[action.musicId]);
      const request: AgentRequest = { ...input, mapping: { weight: prior.weight, n: prior.n } };
      try {
        let result: AgentResult;
        let fallback = '';
        if (agentMode.current !== 'rules') {
          try {
            result = agentMode.current === 'browser'
              ? await runBrowserAgents(request, controller.signal)
              : await requestAgents(request, controller.signal);
          } catch (error) {
            if (controller.signal.aborted) throw error;
            fallback = `${error instanceof Error ? error.message : 'The model failed.'} The rule-based agents handled this one.`;
            result = runRuleAgents(request);
          }
        } else {
          result = runRuleAgents(request);
        }
        if (epoch !== agentEpoch.current || !run.current.active) return;
        if (fallback) pushEvent('system', fallback);
        const cellKey = `${goal}|${action.musicId}`;
        const beforeCell = run.current.stateMap.cells[cellKey];
        run.current.stateMap = applyAgentMapping(run.current.stateMap, request, result);
        const next = mapWeight(run.current.stateMap, goal, NODE_BY_ID[action.musicId]);
        const changed = next.n !== prior.n;
        const afterCell = run.current.stateMap.cells[cellKey];
        const mappingNote = `${GOAL_NAME[goal]} → ${action.genre}: ${prior.weight.toFixed(2)} → ${next.weight.toFixed(2)} (n=${next.n})`;
        report('observer', result.observer.analysis, { model: result.model });
        report('mapper', changed ? labelMapperReason(result.mapper.reason, GOAL_NAME[goal], action.genre, prior.weight, next.weight) : result.mapper.reason, {
          model: result.model,
          subject: changed ? '✓ saved to map' : '· no change',
          change: changed && afterCell ? { id: `${Date.now()}-${cellKey}`, goal, musicId: action.musicId, genre: action.genre, before: beforeCell, after: afterCell, fromWeight: prior.weight } : undefined,
        });
        pushEvent('mapping', `${result.model} · ${changed ? 'Applied' : 'Held'} ${mappingNote}`);
        if (outcome) outcome.mode = result.model === RULE_MODEL ? "rule-agents" : `llm:${result.model}`;
        save();
        setUi((p) => ({ ...p, agentReady: true, agentModel: fallback ? p.agentModel : result.model, agentError: '', stateMap: run.current.stateMap, lastNote: outcome && p.lastOutcome === outcome ? mappingNote : p.lastNote, events: [...run.current.events] }));
      } catch (error) {
        if (epoch !== agentEpoch.current || controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : 'Agent analysis failed. No mapping change applied.';
        if (outcome) outcome.mode = 'model-unavailable';
        pushEvent('system', message);
        save();
        setUi((p) => ({ ...p, agentError: message, agentReady: false, events: [...run.current.events] }));
      } finally {
        if (epoch === agentEpoch.current) {
          agentPending.current -= 1;
          agentAbort.current = null;
          setUi((p) => ({ ...p, agentPending: agentPending.current }));
        }
      }
    });
  }, [save]);

  const planNext = useCallback((notice = '', switchFrom?: string) => {
    const hub = hubRef.current;
    const engine = engineRef.current;
    if (!hub || !engine) return;
    const snapshot = hub.snapshot();
    const belief = heuristicBelief(snapshot, run.current.goal);
    const ctx = {
      goal: run.current.goal,
      belief,
      snapshot,
      current: run.current.selected
        ? { style: run.current.selected.style, bpm: run.current.selected.bpm, key: run.current.selected.key, intensity: run.current.selected.intensity }
        : undefined,
      memory: run.current.memory,
      stateMap: run.current.stateMap,
      blockedTrackIds: run.current.blockedTrackIds,
      disallowed: stored.current.preferences.disallowedStyles,
      seed: run.current.seed,
      planIndex: run.current.planIndex++,
    };
    const { candidates, scored, selected, selection } = planAndScore(ctx, switchFrom, run.current.recentMusicIds);
    run.current.selected = selected.action;
    run.current.recentMusicIds = [...run.current.recentMusicIds.filter((id) => id !== selected.action.musicId), selected.action.musicId];
    run.current.before = snapshot;
    run.current.actionGoal = run.current.goal;
    run.current.feedbackGiven = false;
    engine.play(selected.action, run.current.goal, run.current.blockedTrackIds);
    pushEvent('policy', `Selection policy · ${selection.reason}`);
    pushEvent('decision', `${candidates.length} candidates · ${candidates.map((c) => c.genre).join(' / ')}`);
    pushEvent('action', `Selected ${selected.action.genre} · score ${selected.score.toFixed(2)} · target ${selected.action.bpm} BPM (recordings retain their original tempo)`);
    const context = contextKey(run.current.goal, snapshot);
    setUi((p) => ({
      ...p,
      snapshot,
      belief,
      context,
      scored,
      selection,
      selected: selected.action,
      phase: 'playing',
      feedbackGiven: false,
      notice,
      events: [...run.current.events],
      memory: run.current.memory,
    }));
  }, []);

  const finalize = useCallback(
    (feedback?: FeedbackKind, _reason?: 'switch' | 'ended'): { reward?: number; note: string } => {
      const sel = run.current.selected;
      const before = run.current.before;
      const hub = hubRef.current;
      if (!sel || !before || !hub) return { note: 'no action to evaluate' };
      // Ratings count toward the state the listener has selected NOW, even if this song was
      // planned under an earlier state.
      const goal = run.current.goal;
      const trackId = engineRef.current?.playback().track?.id;
      if (feedback === 'dislike' && trackId && !run.current.blockedTrackIds.includes(trackId)) {
        run.current.blockedTrackIds = [...run.current.blockedTrackIds, trackId];
        pushEvent('policy', `Recording blocked · ${trackId} · other songs in this genre remain eligible`);
      }
      const after = hub.snapshot();
      const result = computeReward({
        goal,
        feedback,
        before,
        after,
        targetCadence: goal === 'energize' ? run.current.targetCadence : undefined,
      });
      const context = contextKey(goal, before);
      if (result.reward !== undefined) {
        run.current.memory = recordReward(run.current.memory, context, sel.musicId, result.reward);
      }
      const outcome: Outcome = {
        actionId: sel.id,
        musicId: sel.musicId,
        trackId,
        context,
        goal,
        before,
        after,
        feedback,
        reward: result.reward,
        rated: result.rated,
        timestamp: Date.now(),
        mode: feedback === 'like' || feedback === 'dislike' ? 'model-pending' : 'unrated',
      };
      run.current.outcomes = boundOutcomes([...run.current.outcomes, outcome]);
      run.current.feedbackGiven = true;
      pushEvent('feedback', feedback ? `feedback: ${feedback}` : 'track left with no rating');
      pushEvent(
        'reward',
        result.reward !== undefined
          ? `reward ${result.reward.toFixed(2)} · ${result.note} · AI mapping analysis queued`
          : result.note,
      );
      save();
      setUi((p) => ({ ...p, feedbackGiven: true, lastOutcome: outcome, lastNote: result.note, memory: run.current.memory, stateMap: run.current.stateMap, events: [...run.current.events] }));
      if (feedback === 'like' || feedback === 'dislike') analyzeTap(feedback, sel, goal, after, false, outcome);
      return result;
    },
    [analyzeTap, save],
  );

  const tick = useCallback(() => {
    if (!run.current.active) return;
    const hub = hubRef.current;
    const engine = engineRef.current;
    if (!hub || !engine) return;
    const snapshot = hub.snapshot();
    const belief = heuristicBelief(snapshot, run.current.goal);
    const level = engine.level();
    const point = sensoryPoint(snapshot);
    setUi((p) => ({ ...p, snapshot, belief, level, playback: engine.playback(), feed: hub.historySeries(), context: contextKey(run.current.goal, snapshot), trail: [...p.trail.slice(-23), point] }));
  }, []);

  const onTrackEnded = useCallback(() => {
    if (!run.current.active) return;
    if (!run.current.feedbackGiven) finalize(undefined, 'ended');
    planNext('Song finished. Next recommendation uses the latest state and mappings.');
  }, [finalize, planNext]);

  const start = useCallback(async () => {
    if (run.current.active) return;
    setUi((p) => ({ ...p, starting: true, error: '' }));
    try {
      const seed = (Date.now() % 1_000_000) + 7;
      const engine = new AudioEngine((playback) => {
        if (playback.source !== 'loading') pushEvent('action', playback.message);
        setUi((p) => ({ ...p, playback, events: [...run.current.events] }));
      }, onTrackEnded);
      await engine.init(seed);
      engine.setVolume(ui.volume);
      const hub = new SensorHub();
      hubRef.current = hub;
      engineRef.current = engine;
      run.current = {
        ...run.current,
        active: true,
        goal: ui.goal,
        targetCadence: ui.targetCadence,
        seed,
        planIndex: 0,
        events: [],
        agentLog: [],
        selected: null,
        recentMusicIds: [],
        before: null,
        feedbackGiven: false,
        sessions: run.current.sessions + 1,
        stateMap: run.current.stateMap,
      };
      pushEvent('system', `session started · goal ${ui.goal} · all sensor channels randomized (simulation only)`);
      cancelAgentWork();
      setUi((p) => ({
        ...p,
        active: true,
        starting: false,
        selected: null,
        scored: [],
        phase: 'idle',
        paused: false,
        lastOutcome: null,
        agentLog: [],
        trail: [],
        feed: hub.historySeries(),
        events: [...run.current.events],
        sessions: run.current.sessions,
        stateMap: run.current.stateMap,
      }));
      planNext();
      timerRef.current = setInterval(tick, 1000);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setUi((p) => ({ ...p, starting: false, error: `Audio or sensor start failed: ${msg}` }));
    }
  }, [cancelAgentWork, onTrackEnded, planNext, tick, ui.goal, ui.targetCadence, ui.volume]);

  const sendFeedback = useCallback(
    (kind: FeedbackKind) => {
      if (!run.current.active || !run.current.selected || run.current.feedbackGiven) return;
      const sel = run.current.selected;
      if (kind === 'like' || kind === 'dislike') report('listener', `${kind === 'like' ? '❤️ Liked' : '✕ Not for me'} · ${sel.genre} · ${GOAL_NAME[run.current.goal]}`);
      const { reward, note } = finalize(kind);
      if (kind === 'like' || kind === 'neutral') {
        setUi((p) => ({
          ...p,
          notice:
            reward !== undefined
              ? `Saved ${kind} for ${sel.genre}. It keeps playing while the agents talk it over.`
              : `Noted ${kind} for ${sel.genre}. It keeps playing.`,
        }));
        return;
      }
      planNext(
        reward !== undefined
          ? `${kind} saved for ${sel.genre}. Playing something else while the agents talk it over.`
          : `${note}. Dealing the next card.`,
      );
    },
    [finalize, planNext],
  );

  const switchTrack = useCallback(() => {
    const selected = run.current.selected;
    if (!run.current.active || !selected) return;
    const rated = run.current.feedbackGiven;
    if (!rated) finalize(undefined, 'switch');
    const notice = rated
      ? `Switched from ${selected.genre}. Your rating is saved; no extra rating recorded.`
      : `Switched from ${selected.genre} without rating it. Learned preferences are unchanged.`;
    pushEvent('action', notice);
    planNext(notice, selected.musicId);
  }, [analyzeTap, finalize, planNext]);

  const stop = useCallback(() => {
    run.current.active = false;
    cancelAgentWork();
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    engineRef.current?.stop();
    hubRef.current?.stop();
    engineRef.current = null;
    hubRef.current = null;
    save();
    pushEvent('system', 'session stopped · audio and sensors released');
    setUi((p) => ({ ...p, active: false, phase: 'idle', selected: null, paused: false, level: 0, events: [...run.current.events] }));
  }, [cancelAgentWork, save]);

  const togglePause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = !ui.paused;
    if (next) void engine.pause();
    else void engine.resume();
    setUi((p) => ({ ...p, paused: next }));
  }, [ui.paused]);

  const setVolume = useCallback((v: number) => {
    engineRef.current?.setVolume(v);
    setUi((p) => ({ ...p, volume: v }));
  }, []);

  const randomizePosition = useCallback(() => {
    const hub = hubRef.current;
    if (!hub) return;
    hub.randomize();
    const snapshot = hub.snapshot();
    pushEvent('observation', `All simulated sensors randomized · ${snapshot.heartRateBpm} bpm heart rate · ${snapshot.speedMps} m/s · ${snapshot.noiseDb} dBFS noise`);
    setUi((p) => ({
      ...p,
      snapshot,
      feed: hub.historySeries(),
      trail: [...p.trail.slice(-23), sensoryPoint(snapshot)],
      belief: heuristicBelief(snapshot, run.current.goal),
      context: contextKey(run.current.goal, snapshot),
      events: [...run.current.events],
      notice: 'All simulated sensors randomized. Sensory-map position updated.',
    }));
  }, []);

  const clearMemory = useCallback(() => {
    if (!window.confirm('Clear all learned preferences and session history? This cannot be undone.')) return;
    cancelAgentWork();
    clearState();
    run.current.memory = { cells: {} };
    run.current.stateMap = { cells: {} };
    run.current.outcomes = [];
    run.current.blockedTrackIds = [];
    run.current.sessions = 0;
    run.current.agentLog = [];
    pushEvent('system', 'memory cleared — policy reset to prior');
    setUi((p) => ({ ...p, agentLog: [], memory: { cells: {} }, stateMap: { cells: {} }, lastOutcome: null, lastNote: '', notice: 'Learned memory and state→music mapping cleared. The agent is back to its prior.', events: [...run.current.events], sessions: 0 }));
  }, [cancelAgentWork]);

  const setGoal = useCallback((goal: Goal) => {
    if (run.current.active) {
      if (run.current.goal === goal) return;
      run.current.goal = goal;
      pushEvent('policy', `Desired state is now ${goal}: ratings count toward ${goal} and the next song is picked for it.`);
      setUi((p) => ({ ...p, goal, notice: `Now ${goal}. Ratings count toward ${goal}.`, events: [...run.current.events] }));
      return;
    }
    setUi((p) => ({ ...p, goal }));
  }, []);
  const setTargetCadence = useCallback((targetCadence: number) => setUi((p) => ({ ...p, targetCadence })), []);

  // Take back one Mapper change. If the cell is still exactly as that change left it, restore it
  // precisely; if later changes landed on top, remove just this change's contribution.
  const undoMapChange = useCallback((changeId: string) => {
    const message = run.current.agentLog.find((m) => m.change?.id === changeId);
    const change = message?.change;
    if (!message || !change || change.undone) return;
    const key = `${change.goal}|${change.musicId}`;
    const cells = { ...run.current.stateMap.cells };
    const current = cells[key];
    if (current && current.n === change.after.n && Math.abs(current.mean - change.after.mean) < 1e-9) {
      if (change.before) cells[key] = change.before; else delete cells[key];
    } else if (current) {
      const n = current.n - 1;
      const mean = Math.min(1, Math.max(0, current.mean - (change.after.mean - change.fromWeight)));
      if (n <= 0 && !change.before) delete cells[key]; else cells[key] = { n: Math.max(1, n), mean };
    }
    run.current.stateMap = { cells };
    const restored = mapWeight(run.current.stateMap, change.goal, NODE_BY_ID[change.musicId]);
    run.current.agentLog = [
      ...run.current.agentLog.map((m) => m.change?.id === changeId ? { ...m, change: { ...change, undone: true }, subject: '↩ taken back' } : m),
      { t: Date.now(), from: 'listener' as const, text: `↩ You took back the change · ${GOAL_NAME[change.goal]} → ${change.genre} back to ${restored.weight.toFixed(2)}` },
    ].slice(-MAX_MESSAGES);
    pushEvent('mapping', `Taken back · ${GOAL_NAME[change.goal]} → ${change.genre} ${change.after.mean.toFixed(2)} → ${restored.weight.toFixed(2)}`);
    save();
    setUi((p) => ({ ...p, stateMap: run.current.stateMap, agentLog: run.current.agentLog, events: [...run.current.events] }));
  }, [save]);

  const enableBrowserAgents = useCallback(() => {
    if (!webGpuAvailable()) {
      setUi((p) => ({ ...p, browserLlm: { status: 'unsupported', progress: 0, text: 'This browser has no WebGPU. Try desktop Chrome or Edge.' } }));
      return;
    }
    setUi((p) => p.browserLlm.status === 'loading' || p.browserLlm.status === 'ready' ? p : { ...p, browserLlm: { status: 'loading', progress: 0, text: 'Starting…' } });
    loadBrowserLlm((progress, text) => setUi((p) => ({ ...p, browserLlm: { status: 'loading', progress, text } })))
      .then(() => {
        agentMode.current = 'browser';
        setUi((p) => ({ ...p, agentModel: BROWSER_MODEL_LABEL, agentReady: true, browserLlm: { status: 'ready', progress: 1, text: 'Loaded' } }));
      })
      .catch((error) => setUi((p) => ({ ...p, browserLlm: { status: 'error', progress: 0, text: error instanceof Error ? error.message : 'Could not load the model.' } })));
  }, []);
  const enableBrowserAgentsRef = useRef(enableBrowserAgents);
  enableBrowserAgentsRef.current = enableBrowserAgents;

  useEffect(() => {
    const controller = new AbortController();
    void agentHealth(controller.signal).then((health) => {
      if (agentMode.current === 'browser') return;
      agentMode.current = health.ready ? 'llm' : 'rules';
      setUi((p) => ({ ...p, agentModel: health.ready ? health.model : RULE_MODEL, agentReady: true, agentError: '' }));
      if (!health.ready && wantsAutoload()) enableBrowserAgentsRef.current();
    }).catch(() => {
      if (controller.signal.aborted || agentMode.current === 'browser') return;
      agentMode.current = 'rules';
      setUi((p) => ({ ...p, agentModel: RULE_MODEL, agentReady: true, agentError: '' }));
      if (wantsAutoload()) enableBrowserAgentsRef.current();
    });
    return () => controller.abort();
  }, []);

  useEffect(() => () => {
    agentEpoch.current += 1;
    agentAbort.current?.abort();
    if (timerRef.current) clearInterval(timerRef.current);
    engineRef.current?.stop();
    hubRef.current?.stop();
  }, []);

  return { ui, start, stop, sendFeedback, switchTrack, togglePause, setVolume, randomizePosition, clearMemory, setGoal, setTargetCadence, enableBrowserAgents, undoMapChange };
}
