// Three-colour palettes for the animated music card, one per genre on the map.
export type Palette = readonly [string, string, string];

export const PALETTES: Record<string, Palette> = {
  vocal_jazz_standards: ['#7a4a8f', '#c08a3e', '#3a2350'],
  bedroom_pop: ['#f4a7b9', '#a7c7f4', '#c9b6f2'],
  bossa_nova: ['#e8b04b', '#2f8f83', '#f07c5a'],
  quiet_storm: ['#8a3b6e', '#3a1c6a', '#c0567f'],
  alt_hiphop: ['#7a9a4a', '#d9a441', '#3f3f6f'],
  folk: ['#a8844f', '#d9b97b', '#6b8a55'],
  celtic: ['#2f8a5f', '#4a8cb5', '#c8b27a'],
  americana: ['#b5452f', '#d9b26f', '#3a5f8a'],
  delta_blues: ['#2a5aa0', '#8a5a32', '#d08a3c'],
  synthpop: ['#ff3ea5', '#3ec8ff', '#7b3eff'],
  chanson: ['#8f2a3a', '#d6c3a5', '#34507a'],
  kpop_ballad: ['#f7c6d9', '#b8a9f0', '#ffe3c2'],
  canzone: ['#c4562a', '#e8c26a', '#2f7fa8'],
  fado: ['#2f3f6a', '#8f2f45', '#c9a24b'],
  zouk: ['#ff7a59', '#ffc15e', '#2ec4b6'],
  gospel: ['#f5d26b', '#f3e3b5', '#c0602f'],
  motown: ['#e3a72f', '#c0392f', '#3a3a8f'],
  disco: ['#ff4fd8', '#ffd23f', '#6a4cff'],
  house: ['#00c2a8', '#6a5cff', '#ff5fa2'],
  uk_garage: ['#00e0ff', '#a6ff00', '#3a2a7a'],
  drum_and_bass: ['#00ff9c', '#1a4cff', '#00b3ff'],
  dubstep: ['#8f00ff', '#00ff6a', '#3a0a6a'],
  pop_punk: ['#ff2e63', '#08d9d6', '#f9ed69'],
  classic_rock: ['#c0392b', '#e67e22', '#6b4a2a'],
  grunge: ['#6b6b45', '#9a7a52', '#4a4a3a'],
  trap_metal: ['#c40000', '#ff4500', '#3a0a0a'],
  goth: ['#4a1a6a', '#7a1040', '#2a2a4a'],
  uk_drill: ['#2a6bff', '#7a8a9a', '#1a2a4a'],
  chinese_hiphop: ['#d7263d', '#f4b942', '#7a1020'],
  jpop: ['#ff8fb1', '#7cd3ff', '#fff275'],
  latin_pop: ['#ff5e78', '#ffb347', '#45caff'],
  latin_trap: ['#8a2fc2', '#ff2d55', '#3a1050'],
  funk_carioca: ['#00b347', '#ffdf00', '#ff3d7f'],
  salsa: ['#e63946', '#ffb703', '#fb8500'],
  cumbia: ['#f72585', '#4cc9f0', '#ffd166'],
  banda: ['#1d8a4e', '#d62828', '#f4d35e'],
  dancehall: ['#009b3a', '#fed100', '#1a6b2a'],
  ska: ['#e63946', '#f1f1f1', '#2a2a2a'],
  afrobeat_classic: ['#e76f51', '#2a9d8f', '#e9c46a'],
  big_band: ['#c9971b', '#8b1a1a', '#5a3a1a'],
  bluegrass: ['#7a9e33', '#c19a6b', '#7ec4e8'],
  polka: ['#d62828', '#f1faee', '#2a9d8f'],
  flamenco: ['#b0040a', '#f48c06', '#3a0a0a'],
  chaabi: ['#e9c46a', '#2a9d8f', '#c44536'],
  classical_arabic_tarab: ['#1b6a8f', '#c9a227', '#7a3a6a'],
};

const FALLBACK: Palette = ['#c6f36b', '#5b8cff', '#ff7ab6'];

export function paletteFor(musicId: string): Palette {
  return PALETTES[musicId] ?? FALLBACK;
}
