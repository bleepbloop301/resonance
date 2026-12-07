import type { Action, Goal } from '../agent/types';
import { TRACKS } from './tracks';

export type Mood = 'up_bright' | 'up_dark' | 'calm_bright' | 'calm_dark';

export interface LibraryTrack {
  id: string;
  musicId: string;
  mood: Mood | null;
  bpm: number | null;
  key: string | null;
  duration: number | null;
  url: string;
  source: 'library-v1' | 'x11';
}

export interface PlaybackInfo {
  source: 'idle' | 'loading' | 'library' | 'synth';
  track: LibraryTrack | null;
  elapsed: number;
  message: string;
}

const MOOD: Record<Goal, Mood> = {
  focus: 'calm_dark',
  energize: 'up_bright',
  relax: 'calm_bright',
  explore: 'up_dark',
};

export function hasRecording(musicId: string, blockedTrackIds: readonly string[] = []): boolean {
  return TRACKS.some((track) => track.musicId === musicId && !blockedTrackIds.includes(track.id));
}

export function selectTrack(action: Pick<Action, 'musicId' | 'bpm'>, goal: Goal, recentTrackIds: readonly string[] = [], blockedTrackIds: readonly string[] = []): LibraryTrack | null {
  const genre = TRACKS.filter((track) => track.musicId === action.musicId && !blockedTrackIds.includes(track.id));
  const oldest = Math.min(...genre.map((track) => recentTrackIds.lastIndexOf(track.id)));
  const pool = genre.filter((track) => recentTrackIds.lastIndexOf(track.id) === oldest);
  const [energy, tone] = MOOD[goal].split('_');
  const moodRank = (track: LibraryTrack) => track.mood ? (track.mood.startsWith(energy) ? 0 : 2) + (track.mood.endsWith(tone) ? 0 : 1) : 4;
  return pool.sort((a, b) => moodRank(a) - moodRank(b)
    || Math.abs((a.bpm ?? action.bpm) - action.bpm) - Math.abs((b.bpm ?? action.bpm) - action.bpm)
    || a.id.localeCompare(b.id))[0] ?? null;
}
