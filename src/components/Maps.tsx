import type { Goal, SensorSnapshot, StateMusicMap } from '../agent/types';
import { MUSIC_NODES, STATE_TARGET, defaultWeight, mapWeight, stateFit } from '../maps/musicMap';
import { sensoryPoint, type SensoryPoint } from '../maps/sensory';

const STATE_ORDER: Goal[] = ['focus', 'energize', 'relax', 'explore'];
const STATE_COLOR: Record<Goal, string> = {
  focus: '#d8ff5f',
  energize: '#ffb98f',
  relax: '#8fe3c5',
  explore: '#c8a2ff',
};
const STATE_POS: Record<Goal, [number, number]> = {
  focus: [88, 72],
  energize: [252, 72],
  relax: [88, 224],
  explore: [252, 224],
};

export function SensoryMap({ snapshot, trail }: { snapshot: SensorSnapshot | null; trail: SensoryPoint[] }) {
  const p = sensoryPoint(snapshot);
  const x = 22 + p.motion * 272;
  const y = 206 - p.noise * 172;
  return (
    <svg className="map" viewBox="0 0 316 232" role="img" aria-label="Sensory map: motion versus environmental noise">
      <rect x="20" y="16" width="278" height="196" rx="12" className="map__bg" />
      {[0.33, 0.66].map((f) => (
        <g key={f}>
          <line x1={20 + f * 278} y1="16" x2={20 + f * 278} y2="212" className="map__grid" />
          <line x1="20" y1={16 + f * 196} x2="298" y2={16 + f * 196} className="map__grid" />
        </g>
      ))}
      <text x="26" y="224" className="map__axis">still</text>
      <text x="268" y="224" className="map__axis">moving</text>
      <text x="4" y="204" className="map__axis">quiet</text>
      <text x="18" y="22" className="map__axis">loud</text>
      <text x="66" y="42" className="map__quad">still · loud</text>
      <text x="208" y="42" className="map__quad">moving · loud</text>
      <text x="66" y="198" className="map__quad">still · quiet</text>
      <text x="208" y="198" className="map__quad">moving · quiet</text>
      {trail.length > 1 && (
        <polyline
          className="map__trail"
          points={trail.map((t) => `${22 + t.motion * 272},${206 - t.noise * 172}`).join(' ')}
        />
      )}
      <circle cx={x} cy={y} r="12" className="map__pulse" />
      <circle cx={x} cy={y} r="6" className="map__point" />
      <text x={Math.min(x + 10, 250)} y={Math.max(y - 10, 28)} className="map__label">
        you
      </text>
    </svg>
  );
}

export function StateMap({ goal, snapshot, active, onSelect }: { goal: Goal; snapshot: SensorSnapshot | null; active: boolean; onSelect: (g: Goal) => void }) {
  const point = sensoryPoint(snapshot);
  return (
    <div className="state-cards">
      {STATE_ORDER.map((s) => {
        const fit = stateFit(s, point);
        return (
          <button
            key={s}
            className={`state ${goal === s ? 'state--sel' : ''}`}
            style={{ borderColor: goal === s ? STATE_COLOR[s] : undefined }}
            onClick={() => onSelect(s)}
            aria-pressed={goal === s}
          >
            <span className="state__name" style={{ color: STATE_COLOR[s] }}>{s}</span>
            <span className="state__fit">sensory fit {Math.round(fit * 100)}%</span>
            <span className="state__bar"><i style={{ width: `${fit * 100}%`, background: STATE_COLOR[s] }} /></span>
            <span className="state__target">target: {STATE_TARGET[s].motion > 0.5 ? 'moving' : 'still'} · {STATE_TARGET[s].noise > 0.4 ? 'loud' : 'quiet'}</span>
          </button>
        );
      })}
      <p className="fine">
        {active ? 'Tap a state to re-plan immediately.' : 'Pick the desired state before starting.'} The agent does not override your choice; it learns which music belongs under each state.
      </p>
    </div>
  );
}

function primaryState(id: string): Goal {
  const node = MUSIC_NODES.find((n) => n.id === id)!;
  return STATE_ORDER.reduce((best, s) => ((node.states[s] ?? 0) > (node.states[best] ?? 0) ? s : best), 'focus' as Goal);
}

function nodeLayout(): { id: string; gx: number; gy: number; primary: Goal }[] {
  const groups: Record<Goal, typeof MUSIC_NODES> = { focus: [], energize: [], relax: [], explore: [] };
  for (const node of MUSIC_NODES) groups[primaryState(node.id)].push(node);
  const out: { id: string; gx: number; gy: number; primary: Goal }[] = [];
  for (const state of STATE_ORDER) {
    const [cx, cy] = STATE_POS[state];
    const n = groups[state].length;
    groups[state].forEach((node, i) => {
      const angle = (Math.PI * 2 * i) / Math.max(n, 1) - Math.PI / 2;
      const radius = i % 2 === 0 ? 60 : 46;
      out.push({ id: node.id, gx: cx + Math.cos(angle) * radius, gy: cy + Math.sin(angle) * radius, primary: state });
    });
  }
  return out;
}

const LAYOUT = nodeLayout();

export function MusicMap({ goal, stateMap, selectedId }: { goal: Goal; stateMap: StateMusicMap; selectedId: string | null }) {
  const center = STATE_POS[goal];
  const rows = MUSIC_NODES.map((node) => ({ node, ...mapWeight(stateMap, goal, node), defaultW: defaultWeight(node, goal) }));
  const labelled = new Set(
    [...rows].filter((r) => r.defaultW > 0.05 || r.learned).sort((a, b) => b.weight - a.weight).slice(0, 4).map((r) => r.node.id),
  );
  return (
    <svg className="map map--music" viewBox="0 0 340 300" role="img" aria-label="Music map: genres grouped by state, with learned mapping weights">
      {STATE_ORDER.map((s) => {
        const [cx, cy] = STATE_POS[s];
        return (
          <g key={s}>
            <circle cx={cx} cy={cy} r="30" className={`map__state ${s === goal ? 'map__state--sel' : ''}`} style={{ stroke: STATE_COLOR[s] }} />
            <text x={cx} y={cy + 4} className="map__state-label" style={{ fill: STATE_COLOR[s] }}>{s}</text>
          </g>
        );
      })}
      {LAYOUT.map((pos) => {
        const row = rows.find((r) => r.node.id === pos.id)!;
        const isGoalCluster = pos.primary === goal;
        const visible = isGoalCluster && (row.defaultW > 0.05 || row.learned);
        const r = 4 + row.weight * 9;
        const isSel = row.node.id === selectedId;
        const showText = visible && (labelled.has(row.node.id) || isSel);
        return (
          <g key={pos.id} opacity={visible ? 1 : 0.18}>
            <line x1={center[0]} y1={center[1]} x2={pos.gx} y2={pos.gy} className="map__link" strokeWidth={0.8 + row.weight * 2.6} opacity={visible ? 0.5 : 0.1} style={{ stroke: STATE_COLOR[goal] }} />
            <circle cx={pos.gx} cy={pos.gy} r={r} className={`map__node ${isSel ? 'map__node--sel' : ''}`} style={{ fill: STATE_COLOR[pos.primary] }} />
            {showText && (
              <>
                <text x={pos.gx} y={pos.gy - r - 4} className="map__genre">{row.node.genre}</text>
                <text x={pos.gx} y={pos.gy + r + 9} className="map__weight">
                  {Math.round(row.weight * 100)}%{row.learned ? ` · n${row.n}` : ''}
                </text>
              </>
            )}
          </g>
        );
      })}
      <text x="8" y="292" className="map__axis">
        node size &amp; line = state→music weight · dim = other states
      </text>
    </svg>
  );
}
