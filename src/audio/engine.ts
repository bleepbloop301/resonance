import type { Action, Goal, Style } from '../agent/types';
import { clamp } from '../agent/rand';
import { hasRecording, selectTrack, type LibraryTrack, type PlaybackInfo } from './library';

const NOTE: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };

const PROGRESSIONS: Record<Style, number[]> = {
  ambient: [0, 5, 3, 4],
  lofi: [0, 3, 5, 4],
  electronic: [0, 5, 3, 4],
  acoustic: [0, 4, 5, 3],
};

const STYLE_MIX: Record<Style, { pad: number; bass: number; lead: number; drums: number; noise: number }> = {
  ambient: { pad: 0.34, bass: 0.17, lead: 0.1, drums: 0, noise: 0.1 },
  lofi: { pad: 0.2, bass: 0.2, lead: 0.1, drums: 0.3, noise: 0.09 },
  electronic: { pad: 0.16, bass: 0.22, lead: 0.1, drums: 0.32, noise: 0 },
  acoustic: { pad: 0.19, bass: 0.18, lead: 0.12, drums: 0.12, noise: 0 },
};

type Layer = 'pad' | 'bass' | 'lead' | 'drums' | 'noise';

interface Config {
  style: Style;
  bpm: number;
  key: string;
  intensity: number;
  instruments: string[];
}

function parseKey(key: string): { root: number; major: boolean; scale: number[] } {
  const m = /^([A-G])([#b]?)(m?)$/.exec(key.trim());
  const root = 48 + (m ? NOTE[m[1] + m[2]] ?? 0 : 0);
  const major = m ? m[3] !== 'm' : false;
  return { root, major, scale: major ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10] };
}

function degreeMidi(root: number, scale: number[], degree: number): number {
  return root + scale[((degree % 7) + 7) % 7] + 12 * Math.floor(degree / 7);
}

function midiToFreq(m: number): number {
  return 440 * 2 ** ((m - 69) / 12);
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private compressor!: DynamicsCompressorNode;
  private analyser!: AnalyserNode;
  private layers!: Record<Layer, GainNode>;
  private noise: AudioBufferSourceNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private step = 0;
  private nextTime = 0;
  private cfg: Config = { style: 'lofi', bpm: 96, key: 'Am', intensity: 0.45, instruments: [] };
  private target: Config | null = null;
  private motif: (number | null)[] = [];
  private seed = 1;
  private vol = 0.85;
  private noiseBuf: AudioBuffer | null = null;
  private synthBus!: GainNode;
  private recording: AudioBufferSourceNode | null = null;
  private request = 0;
  private controller: AbortController | null = null;
  private recentTrackIds: string[] = [];
  private startedAt = 0;
  private info: PlaybackInfo = { source: 'idle', track: null, elapsed: 0, message: '' };

  constructor(private onPlayback?: (info: PlaybackInfo) => void, private onEnded?: () => void) {}

  playback(): PlaybackInfo {
    const elapsed = this.info.source === 'library' && this.ctx ? Math.max(0, this.ctx.currentTime - this.startedAt) : 0;
    return { ...this.info, elapsed: this.info.track?.duration ? Math.min(elapsed, this.info.track.duration) : elapsed };
  }

  private report(info: PlaybackInfo): void {
    this.info = info;
    this.onPlayback?.(info);
  }

  async init(seed: number): Promise<void> {
    this.seed = seed;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctx();
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.55 * this.vol;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -18;
    this.compressor.ratio.value = 3;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.compressor.connect(this.master);
    this.master.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    this.synthBus = ctx.createGain();
    this.synthBus.gain.value = 0;
    this.synthBus.connect(this.compressor);
    this.layers = {} as Record<Layer, GainNode>;
    (['pad', 'bass', 'lead', 'drums', 'noise'] as Layer[]).forEach((name) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.synthBus);
      this.layers[name] = g;
    });

    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = ctx.createBufferSource();
    this.noise.buffer = this.noiseBuf;
    this.noise.loop = true;
    this.noise.connect(this.layers.noise);
    this.noise.start();

    this.buildMotif();
    await ctx.resume();
  }

  private buildMotif(): void {
    let a = this.seed >>> 0;
    const rand = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    this.motif = Array.from({ length: 16 }, () => (rand() < 0.55 ? Math.floor(rand() * 5) : null));
  }

  play(action: Action, goal: Goal, blockedTrackIds: readonly string[] = []): void {
    if (!this.ctx) return;
    const request = ++this.request;
    this.controller?.abort();
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.recording?.stop();
    this.recording?.disconnect();
    this.recording = null;
    this.synthBus.gain.setValueAtTime(0, this.ctx.currentTime);
    const track = selectTrack(action, goal, this.recentTrackIds, blockedTrackIds);
    if (!track) {
      if (hasRecording(action.musicId)) {
        this.report({ source: 'idle', track: null, elapsed: 0, message: 'All recordings for this genre were disliked.' });
      } else {
        this.playSynth(action, 'No exact-genre recording; procedural fallback.');
      }
      return;
    }
    this.controller = new AbortController();
    this.report({ source: 'loading', track, elapsed: 0, message: `Loading ${track.id}` });
    void this.loadRecording(track, action, request, this.controller.signal);
  }

  private async loadRecording(track: LibraryTrack, action: Action, request: number, signal: AbortSignal): Promise<void> {
    const ctx = this.ctx!;
    try {
      const response = await fetch(track.url, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (request !== this.request || this.ctx !== ctx) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = false;
      source.onended = () => {
        if (request !== this.request || this.ctx !== ctx || this.recording !== source) return;
        source.disconnect();
        this.recording = null;
        this.onEnded?.();
      };
      source.connect(this.compressor);
      source.start();
      this.recording = source;
      this.startedAt = ctx.currentTime;
      this.recentTrackIds = [...this.recentTrackIds.filter((id) => id !== track.id), track.id];
      this.report({ source: 'library', track: { ...track, duration: buffer.duration }, elapsed: 0, message: `HeartMuLa pre-generated recording · ${track.source} · ${track.id}` });
    } catch {
      if (request !== this.request || this.ctx !== ctx) return;
      this.playSynth(action, 'Recording unavailable; procedural fallback.');
    }
  }

  private playSynth(action: Action, message: string): void {
    if (!this.ctx) return;
    this.synthBus.gain.setValueAtTime(1, this.ctx.currentTime);
    this.report({ source: 'synth', track: null, elapsed: 0, message });
    this.target = { style: action.style, bpm: action.bpm, key: action.key, intensity: action.intensity, instruments: action.instruments };
    if (this.timer === null) {
      this.cfg = { ...this.target };
      this.step = 0;
      this.nextTime = this.ctx.currentTime + 0.08;
      this.setLayerMix(this.cfg, 0.05);
      this.timer = setInterval(() => this.tick(), 25);
    }
  }

  private tick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.target) return;
    while (this.nextTime < ctx.currentTime + 0.16) {
      this.scheduleStep(this.step, this.nextTime);
      this.step += 1;
      this.nextTime += 60 / this.cfg.bpm / 4;
    }
  }

  private applyTargetAtBar(): void {
    if (!this.target) return;
    if (this.cfg.bpm !== this.target.bpm) {
      const diff = this.target.bpm - this.cfg.bpm;
      this.cfg.bpm += clamp(diff, -2, 2);
    }
    if (this.cfg.key !== this.target.key) this.cfg.key = this.target.key;
    this.cfg.intensity = this.target.intensity;
    if (this.cfg.style !== this.target.style || this.cfg.instruments.join() !== this.target.instruments.join()) {
      this.cfg.style = this.target.style;
      this.cfg.instruments = [...this.target.instruments];
    }
    this.setLayerMix(this.cfg, 0.3);
  }

  private setLayerMix(cfg: Config, ramp: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const mix = STYLE_MIX[cfg.style];
    const scale = 0.55 + 0.45 * cfg.intensity;
    const has = (i: string) => cfg.instruments.includes(i);
    const targets: Record<Layer, number> = {
      pad: has('pad') ? mix.pad * scale : 0,
      bass: has('bass') ? mix.bass * scale : 0,
      lead: has('lead') || has('arp') ? mix.lead * scale : 0,
      drums: has('kick') || has('snare') || has('hat') ? mix.drums * scale : 0,
      noise: mix.noise * (0.4 + 0.6 * cfg.intensity),
    };
    (Object.keys(targets) as Layer[]).forEach((layer) => {
      const g = this.layers[layer].gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(Math.max(g.value, 0.0001), t);
      g.linearRampToValueAtTime(Math.max(targets[layer], 0.0001), t + ramp);
    });
  }

  private scheduleStep(step: number, t: number): void {
    const s = step % 16;
    if (s === 0) this.applyTargetAtBar();
    const cfg = this.cfg;
    const bar = Math.floor(step / 16);
    const { root, scale, major } = parseKey(cfg.key);
    const prog = PROGRESSIONS[cfg.style];
    const deg = prog[bar % prog.length];
    const chord = [0, 2, 4, 6].map((o) => degreeMidi(root, scale, deg + o));
    const stepDur = 60 / cfg.bpm / 4;

    if (s === 0) this.pad(chord, t, stepDur * 16, cfg, major);
    this.bassStep(cfg, chord[0], s, t, stepDur);
    this.leadStep(cfg, chord, s, t, stepDur);
    this.drumStep(cfg, s, t);
  }

  private pad(chord: number[], t: number, dur: number, cfg: Config, major: boolean): void {
    if (!cfg.instruments.includes('pad')) return;
    const cutoff = 500 + cfg.intensity * 2000;
    chord.forEach((m, i) => {
      const o = this.ctx!.createOscillator();
      o.type = cfg.style === 'ambient' ? 'sine' : 'triangle';
      o.frequency.value = midiToFreq(m + 12);
      const f = this.ctx!.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cutoff;
      const g = this.ctx!.createGain();
      const amp = (cfg.style === 'lofi' ? 0.055 : 0.045) / (i + 1);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(amp, t + Math.min(1.2, dur * 0.15));
      g.gain.setValueAtTime(amp, t + dur * 0.8);
      g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.4);
      o.connect(f).connect(g).connect(this.layers.pad);
      o.start(t);
      o.stop(t + dur + 0.5);
    });
    if (cfg.style === 'lofi' && major) {
      // warm seventh on major chords is intentionally absent; the minor scale shapes the harmony
    }
  }

  private bassStep(cfg: Config, rootMidi: number, s: number, t: number, stepDur: number): void {
    if (!cfg.instruments.includes('bass')) return;
    const style = cfg.style;
    const hit = style === 'ambient' ? s === 0 : style === 'electronic' ? s % 4 === 0 : style === 'lofi' ? s === 0 || s === 6 || s === 10 : s === 0 || s === 8;
    if (!hit) return;
    const dur = style === 'ambient' ? stepDur * 14 : style === 'lofi' ? stepDur * 3 : stepDur * 1.6;
    const o = this.ctx!.createOscillator();
    o.type = style === 'electronic' ? 'sawtooth' : 'triangle';
    o.frequency.value = midiToFreq(rootMidi - 12);
    const f = this.ctx!.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = style === 'electronic' ? 420 : 650;
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f).connect(g).connect(this.layers.bass);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private leadStep(cfg: Config, chord: number[], s: number, t: number, stepDur: number): void {
    const style = cfg.style;
    const arp = style === 'electronic' && cfg.instruments.includes('arp') && cfg.intensity > 0.5;
    if (arp) {
      const note = chord[s % 3] + 12;
      this.pluck(note, t, stepDur * 0.9, 0.09, 'square', 1800);
      return;
    }
    if (!cfg.instruments.includes('lead')) return;
    const density = style === 'ambient' ? 8 : style === 'electronic' ? 2 : 4;
    const m = this.motif[s];
    if (s % density !== 0 || m === null) return;
    if (style === 'lofi' && s % 8 !== 4 && s !== 0) return;
    const note = chord[0] + 12 + [0, 2, 4, 7, 9][m % 5];
    this.pluck(note, t, stepDur * (style === 'ambient' ? 6 : 2), 0.08, style === 'electronic' ? 'sawtooth' : 'triangle', 2400);
  }

  private pluck(midi: number, t: number, dur: number, amp: number, type: OscillatorType, cutoff: number): void {
    const o = this.ctx!.createOscillator();
    o.type = type;
    o.frequency.value = midiToFreq(midi);
    const f = this.ctx!.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(f).connect(g).connect(this.layers.lead);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private drumStep(cfg: Config, s: number, t: number): void {
    const style = cfg.style;
    const intensity = cfg.intensity;
    const kick =
      style === 'electronic' ? s % 4 === 0 : style === 'lofi' ? s === 0 || s === 6 || s === 8 || s === 11 : style === 'acoustic' ? s === 0 || s === 8 : false;
    const snare = style === 'electronic' ? s === 4 || s === 12 : style === 'lofi' ? s === 4 || s === 12 : style === 'acoustic' ? s === 4 || s === 12 : false;
    const hat = style === 'electronic' ? s % 4 === 2 : style === 'lofi' ? s % 2 === 0 : style === 'acoustic' ? s % 4 === 2 : false;

    if (kick && cfg.instruments.includes('kick') && intensity > 0.28) this.kick(t);
    if (snare && cfg.instruments.includes('snare') && intensity > 0.4) this.snare(t);
    if (hat && cfg.instruments.includes('hat') && intensity > 0.3) this.hat(t, 0.06 + intensity * 0.05);
  }

  private kick(t: number): void {
    const o = this.ctx!.createOscillator();
    const g = this.ctx!.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.layers.drums);
    o.start(t);
    o.stop(t + 0.32);
  }

  private snare(t: number): void {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx!.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1800;
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.34, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    src.connect(f).connect(g).connect(this.layers.drums);
    src.start(t);
    src.stop(t + 0.16);
  }

  private hat(t: number, amp: number): void {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx!.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7500;
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(amp, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    src.connect(f).connect(g).connect(this.layers.drums);
    src.start(t);
    src.stop(t + 0.07);
  }

  level(): number {
    if (!this.ctx || !this.analyser) return 0;
    const buf = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    return clamp(Math.sqrt(sum / buf.length) * 4, 0, 1);
  }

  setVolume(v: number): void {
    this.vol = clamp(v, 0, 1);
    if (this.ctx) this.master.gain.setTargetAtTime(0.55 * this.vol, this.ctx.currentTime, 0.05);
  }

  async pause(): Promise<void> {
    await this.ctx?.suspend();
  }

  async resume(): Promise<void> {
    await this.ctx?.resume();
  }

  stop(): void {
    this.request += 1;
    this.controller?.abort();
    this.recording?.stop();
    this.recording?.disconnect();
    this.recording = null;
    this.info = { source: 'idle', track: null, elapsed: 0, message: '' };
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.noise?.stop();
    this.noise = null;
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}
