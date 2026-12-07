import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../src/audio/engine';
import { hasRecording, selectTrack } from '../src/audio/library';
import { TRACKS } from '../src/audio/tracks';
import type { Action } from '../src/agent/types';

function parameter() {
  return { value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() };
}

function node() {
  return { loop: false, onended: null as (() => void) | null, connect: vi.fn().mockReturnThis(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), gain: parameter(), frequency: parameter(), threshold: parameter(), ratio: parameter(), getByteTimeDomainData: vi.fn() };
}

class TestContext {
  currentTime = 0;
  sampleRate = 100;
  destination = node();
  createGain = vi.fn(node);
  createDynamicsCompressor = vi.fn(node);
  createAnalyser = vi.fn(node);
  createBufferSource = vi.fn(node);
  createOscillator = vi.fn(node);
  createBiquadFilter = vi.fn(node);
  createBuffer = vi.fn(() => ({ getChannelData: () => new Float32Array(200) }));
  decodeAudioData = vi.fn(async () => ({ duration: 60 }));
  resume = vi.fn(async () => undefined);
  suspend = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
}

const action: Action = { id: 'one', musicId: 'bossa_nova', genre: 'bossa nova', family: 'latin', style: 'acoustic', bpm: 90, key: 'Am', instruments: ['pad'], intensity: 0.3, complexity: 0.3, rationale: '', predictedReward: 0.5, mapWeight: 0.9, uncertainty: 0.2 };
let engine: AudioEngine;
let onEnded: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.stubGlobal('window', { AudioContext: TestContext });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
  onEnded = vi.fn();
  engine = new AudioEngine(undefined, onEnded);
  await engine.init(1);
});

afterEach(() => {
  engine.stop();
  vi.unstubAllGlobals();
});

describe('track blocking', () => {
  it('excludes the exact recording before mood and full-genre history ranking', () => {
    const blocked = selectTrack(action, 'relax')!;
    const blockedIds: readonly string[] = [blocked.id];
    const allowed = TRACKS.filter((track) => track.musicId === action.musicId && track.id !== blocked.id);
    expect(allowed.length).toBeGreaterThan(0);
    expect(hasRecording(action.musicId, blockedIds)).toBe(true);

    for (const goal of ['focus', 'energize', 'relax', 'explore'] as const) {
      const history: string[] = [];
      for (let i = 0; i < allowed.length; i++) {
        const track = selectTrack(action, goal, history, blockedIds)!;
        expect(track.musicId).toBe(action.musicId);
        expect(track.id).not.toBe(blocked.id);
        expect(history).not.toContain(track.id);
        history.push(track.id);
      }
      expect(new Set(history)).toEqual(new Set(allowed.map((track) => track.id)));
      expect(selectTrack(action, goal, history, blockedIds)?.id).toBe(history[0]);
    }
  });

  it('has no recording or selection when every exact-genre track is blocked', () => {
    const blockedIds = TRACKS.filter((track) => track.musicId === action.musicId).map((track) => track.id);
    expect(hasRecording(action.musicId)).toBe(true);
    expect(hasRecording(action.musicId, blockedIds)).toBe(false);
    expect(selectTrack(action, 'relax', [], blockedIds)).toBeNull();
    expect(selectTrack(action, 'relax', blockedIds, blockedIds)).toBeNull();
    expect(hasRecording('disco', blockedIds)).toBe(true);
    expect(selectTrack({ ...action, musicId: 'disco' }, 'energize', [], blockedIds)?.musicId).toBe('disco');
  });
});

describe('audio playback', () => {
  it('decodes a real-track selection and shares pause, resume and volume controls', async () => {
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    const context = engine.ctx as unknown as TestContext;
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/audio/L1_bossa_nova'), expect.any(Object));
    context.currentTime = 3;
    expect(engine.playback().elapsed).toBe(3);
    await engine.pause();
    expect(context.suspend).toHaveBeenCalledOnce();
    await engine.resume();
    expect(context.resume).toHaveBeenCalledTimes(2);
    engine.setVolume(0.4);
    expect(context.createGain.mock.results[0].value.gain.setTargetAtTime).toHaveBeenCalledWith(0.55 * 0.4, 3, 0.05);
    const source = context.createBufferSource.mock.results.at(-1)!.value;
    expect(source.start).toHaveBeenCalledOnce();
    engine.stop();
    expect(source.stop).toHaveBeenCalledOnce();
  });

  it('plays the complete decoded recording once and reports only its natural end', async () => {
    const context = engine.ctx as unknown as TestContext;
    context.decodeAudioData.mockResolvedValueOnce({ duration: 47.5 });
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    const source = context.createBufferSource.mock.results.at(-1)!.value;
    expect(source.loop).toBe(false);
    expect(engine.playback().track?.duration).toBe(47.5);
    context.currentTime = 20;
    expect(engine.playback().elapsed).toBe(20);
    expect(onEnded).not.toHaveBeenCalled();
    expect(source.stop).not.toHaveBeenCalled();
    await engine.pause();
    await engine.resume();
    expect(onEnded).not.toHaveBeenCalled();
    context.currentTime = 48;
    source.onended!();
    expect(onEnded).toHaveBeenCalledOnce();
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(engine.playback().elapsed).toBe(47.5);
    source.onended!();
    expect(onEnded).toHaveBeenCalledOnce();
  });

  it('ignores old end events after a manual switch or session stop', async () => {
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    const context = engine.ctx as unknown as TestContext;
    const previous = context.createBufferSource.mock.results.at(-1)!.value;
    engine.play({ ...action, musicId: 'disco' }, 'energize');
    previous.onended!();
    expect(onEnded).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    const current = context.createBufferSource.mock.results.at(-1)!.value;
    previous.onended!();
    expect(onEnded).not.toHaveBeenCalled();
    expect(engine.playback().track?.musicId).toBe('disco');
    engine.stop();
    current.onended!();
    expect(onEnded).not.toHaveBeenCalled();
  });

  it('can advance to another recording from the natural-end callback', async () => {
    onEnded.mockImplementation(() => engine.play({ ...action, musicId: 'disco' }, 'energize'));
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    const context = engine.ctx as unknown as TestContext;
    const source = context.createBufferSource.mock.results.at(-1)!.value;
    source.onended!();
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    expect(engine.playback().track?.musicId).toBe('disco');
    expect(onEnded).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(source.stop).not.toHaveBeenCalled();
  });

  it('remembers recordings across genre changes', async () => {
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    const firstId = engine.playback().track!.id;
    engine.play({ ...action, musicId: 'disco' }, 'energize');
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    expect(engine.playback().track!.id).not.toBe(firstId);
    expect(engine.playback().track!.musicId).toBe('bossa_nova');
  });

  it('plays an alternative in the same genre even with a fresh engine history', async () => {
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    const disliked = engine.playback().track!;
    engine.stop();
    engine = new AudioEngine();
    await engine.init(2);
    vi.mocked(fetch).mockClear();

    engine.play(action, 'relax', [disliked.id]);
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    expect(engine.playback().track!.id).not.toBe(disliked.id);
    expect(engine.playback().track!.musicId).toBe(action.musicId);
    expect(fetch).not.toHaveBeenCalledWith(disliked.url, expect.any(Object));
  });

  it('stops the current recording and stays idle without synth or restart when all tracks are blocked', async () => {
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    const context = engine.ctx as unknown as TestContext;
    const source = context.createBufferSource.mock.results.at(-1)!.value;
    const blockedIds = TRACKS.filter((track) => track.musicId === action.musicId).map((track) => track.id);
    context.currentTime = 3;

    engine.play(action, 'relax', blockedIds);
    expect(source.stop).toHaveBeenCalledOnce();
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(engine.playback()).toEqual({ source: 'idle', track: null, elapsed: 0, message: 'All recordings for this genre were disliked.' });
    engine.play(action, 'energize', blockedIds);
    await engine.resume();
    expect(engine.playback().source).toBe('idle');
    expect(fetch).toHaveBeenCalledOnce();
    expect(context.createBufferSource).toHaveBeenCalledTimes(2);
    expect(context.createOscillator).not.toHaveBeenCalled();
    expect(context.createGain.mock.results[1].value.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 3);
  });

  it('does not restart an in-flight recording after all genre tracks are blocked', async () => {
    const context = engine.ctx as unknown as TestContext;
    let finish!: (buffer: { duration: number }) => void;
    context.decodeAudioData.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(context.decodeAudioData).toHaveBeenCalledOnce());
    const signal = vi.mocked(fetch).mock.calls[0][1]!.signal!;
    const blockedIds = TRACKS.filter((track) => track.musicId === action.musicId).map((track) => track.id);

    engine.play(action, 'relax', blockedIds);
    expect(signal.aborted).toBe(true);
    finish({ duration: 60 });
    await Promise.resolve();
    expect(engine.playback()).toEqual({ source: 'idle', track: null, elapsed: 0, message: 'All recordings for this genre were disliked.' });
    expect(fetch).toHaveBeenCalledOnce();
    expect(context.createBufferSource).toHaveBeenCalledOnce();
  });

  it('falls back to synth for missing genres and failed files', async () => {
    engine.play({ ...action, musicId: 'not_a_genre' }, 'relax');
    expect(engine.playback().source).toBe('synth');
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockRejectedValueOnce(new Error('unavailable'));
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(engine.playback().source).toBe('synth'));
    expect(engine.playback().message).toContain('unavailable');
  });

  it('does not let a slow previous decode replace the switched track', async () => {
    const context = engine.ctx as unknown as TestContext;
    let finish!: (buffer: { duration: number }) => void;
    context.decodeAudioData.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    engine.play(action, 'relax');
    await vi.waitFor(() => expect(context.decodeAudioData).toHaveBeenCalledOnce());
    engine.play({ ...action, musicId: 'disco' }, 'energize');
    await vi.waitFor(() => expect(engine.playback().track?.musicId).toBe('disco'));
    await vi.waitFor(() => expect(engine.playback().source).toBe('library'));
    finish({ duration: 60 });
    await Promise.resolve();
    expect(engine.playback().track?.musicId).toBe('disco');
    expect(context.createBufferSource).toHaveBeenCalledTimes(2);
  });
});
