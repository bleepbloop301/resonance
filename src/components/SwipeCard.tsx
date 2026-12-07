import { useEffect, useRef, useState } from 'react';
import type { Action, Goal, ScoredAction } from '../agent/types';
import type { PlaybackInfo } from '../audio/library';
import { paletteFor } from '../audio/palette';

interface Props {
  action: Action;
  scored: ScoredAction;
  goal: Goal;
  playback: PlaybackInfo;
  feedbackGiven: boolean;
  paused: boolean;
  onLike: () => void;
  onDislike: () => void;
  onSwitch: () => void;
}

export function SwipeCard({ action, playback, feedbackGiven, paused, onLike, onDislike, onSwitch }: Props) {
  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  const [exit, setExit] = useState(false);
  const startRef = useRef({ x: 0, y: 0 });
  const exitTimer = useRef<number | null>(null);

  useEffect(() => {
    setDrag({ x: 0, y: 0, active: false });
    setExit(false);
    return () => {
      if (exitTimer.current !== null) window.clearTimeout(exitTimer.current);
    };
  }, [action.id]);

  const begin = (e: React.PointerEvent<HTMLDivElement>) => {
    if (feedbackGiven || exit || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    startRef.current = { x: e.clientX, y: e.clientY };
    setDrag({ x: 0, y: 0, active: true });
  };

  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.active) return;
    setDrag({ x: e.clientX - startRef.current.x, y: e.clientY - startRef.current.y, active: true });
  };

  const reject = () => {
    if (feedbackGiven || exit) return;
    setExit(true);
    exitTimer.current = window.setTimeout(onDislike, 180);
  };

  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.active) return;
    const x = e.clientX - startRef.current.x;
    setDrag({ x: 0, y: 0, active: false });
    if (x > 90) onLike();
    else if (x < -90) reject();
  };

  const like = () => {
    if (!feedbackGiven && !exit) onLike();
  };

  const x = exit ? -520 : drag.x;
  const rot = exit ? -18 : drag.x * 0.05;
  const source = playback.source === 'library' ? 'HeartMuLa' : playback.source === 'synth' ? 'Synth' : playback.source === 'loading' ? 'Loading' : 'Ready';
  const bpm = playback.source === 'synth' ? action.bpm : playback.track?.bpm;
  const musicalKey = playback.source === 'synth' ? action.key : playback.track?.key;
  const metadata = [bpm != null ? `${bpm} BPM` : null, musicalKey].filter(Boolean).join(' · ');
  const elapsed = Number.isFinite(playback.elapsed) ? Math.max(0, Math.floor(playback.elapsed)) : 0;
  const duration = playback.track?.duration;
  const progress = duration && duration > 0 ? Math.min(100, elapsed / duration * 100) : null;
  const palette = paletteFor(action.musicId);
  const resting = paused || playback.source === 'idle' || playback.source === 'loading';

  return (
    <div className="swipe">
      <div className="swipe__deck">
        <div className="swipe__back swipe__back--2" aria-hidden="true" />
        <div className="swipe__back swipe__back--1" aria-hidden="true" />
      <div
        className={`swipe__card ${drag.active ? 'is-dragging' : ''} ${exit ? 'is-exit' : ''} ${resting ? 'is-paused' : ''}`}
        style={{ transform: `translate(${x}px, ${drag.y * 0.15}px) rotate(${rot}deg)`, '--c1': palette[0], '--c2': palette[1], '--c3': palette[2] } as React.CSSProperties}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={() => setDrag({ x: 0, y: 0, active: false })}
      >
        <div className="swipe__glow" aria-hidden="true"><i /><i /><i /></div>
        <div className="swipe__stamp swipe__stamp--like" style={{ opacity: Math.min(Math.max(drag.x / 90, 0), 1) }} aria-hidden="true">Like</div>
        <div className="swipe__stamp swipe__stamp--nope" style={{ opacity: Math.min(Math.max(-drag.x / 90, 0), 1) }} aria-hidden="true">Next</div>
        <div className="swipe__head">
          <span className="swipe__source"><i className={resting ? '' : 'is-playing'} aria-hidden="true" />{source}</span>
          <span className="swipe__status" role="status">{paused ? 'Paused' : feedbackGiven ? 'Liked' : ''}</span>
        </div>
        <div className="swipe__title">
          <h2 className="swipe__genre">{action.genre}</h2>
          <div className="swipe__metadata">{metadata}</div>
        </div>
        <div className="swipe__eq" aria-hidden="true">
          {Array.from({ length: 29 }, (_, i) => <span key={i} style={{ animationDelay: `${(i % 7) * -0.19}s`, animationDuration: `${1.1 + (i % 5) * 0.16}s`, height: `${16 + (1 - Math.abs(i - 14) / 14) * 48 + ((i * 19) % 27)}%` }} />)}
        </div>
        <div className="swipe__time">
          <span aria-label={`${elapsed} seconds elapsed`}>{elapsed}s</span>
          {progress !== null ? <div className="playback-progress" role="progressbar" aria-label="Recording progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><i style={{ width: `${progress}%` }} /></div> : <div className="playback-progress" aria-hidden="true" />}
          {duration != null && duration > 0 && <span>{Math.round(duration)}s</span>}
        </div>
      </div>
      </div>
      <div className="swipe__actions">
        <button className="feedback-button feedback-button--no" onClick={reject} disabled={feedbackGiven || exit} aria-label="Dislike and next" title="Not for me — dislike and play the next genre">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          <span>Not for me</span>
        </button>
        <button className={`feedback-button feedback-button--yes ${feedbackGiven ? 'is-liked' : ''}`} onClick={like} disabled={feedbackGiven || exit} aria-label="Like this genre" title="Like — save your preference and keep playing">
          <svg width="19" height="19" viewBox="0 0 24 24" fill={feedbackGiven ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" /></svg>
          <span>Like</span>
        </button>
        <button className="feedback-button feedback-button--switch" onClick={onSwitch} disabled={exit} aria-label="Switch to another genre" title="Play something else without rating this genre">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><path d="m5 5 10 7-10 7V5Z" /><path d="M19 5v14" /></svg>
          <span>Switch</span>
        </button>
      </div>
    </div>
  );
}
