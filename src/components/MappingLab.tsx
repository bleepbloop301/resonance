import type { Goal, StateMusicMap } from '../agent/types';
import { MUSIC_NODES, defaultWeight, mapWeight } from '../maps/musicMap';
import { FAMILY_COLOR, pcaProject } from '../maps/pca';

const GOALS: Goal[] = ['focus', 'energize', 'relax', 'explore'];
const GOAL_SHORT: Record<Goal, string> = { focus: 'F', energize: 'E', relax: 'R', explore: 'X' };

export function LatentMap({ stateMap, goal, selectedId }: { stateMap: StateMusicMap; goal: Goal; selectedId: string | null }) {
  const { points, explained } = pcaProject(stateMap, goal);
  const W = 360;
  const H = 300;
  const x0 = 28, x1 = 336, y0 = 24, y1 = 252;
  const px = (x: number) => x0 + x * (x1 - x0);
  const py = (y: number) => y1 - y * (y1 - y0);
  const ranked = [...points].sort((a, b) => b.weight - a.weight);
  const labelled = new Set(ranked.filter((p) => p.weight >= 0.3).slice(0, 9).map((p) => p.id));
  return (
    <svg className="map map--latent" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="PCA projection of the music mapping space">
      <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx="10" className="map__bg" />
      {[0.25, 0.5, 0.75].map((f) => (
        <g key={f}>
          <line x1={x0 + f * (x1 - x0)} y1={y0} x2={x0 + f * (x1 - x0)} y2={y1} className="map__grid" />
          <line x1={x0} y1={y0 + f * (y1 - y0)} x2={x1} y2={y0 + f * (y1 - y0)} className="map__grid" />
        </g>
      ))}
      <text x={x0} y={y1 + 16} className="map__axis">PC1 · {Math.round(explained[0] * 100)}% variance</text>
      <text x={x1} y={y1 + 16} textAnchor="end" className="map__axis">PC2 · {Math.round(explained[1] * 100)}%</text>
      {points.map((p) => {
        const isSel = p.id === selectedId;
        const r = 3 + p.weight * 7;
        return (
          <g key={p.id}>
            {isSel && <circle cx={px(p.x)} cy={py(p.y)} r={r + 4} className="map__latent-ring" />}
            <circle cx={px(p.x)} cy={py(p.y)} r={r} style={{ fill: FAMILY_COLOR[p.family] ?? '#d8ff5f' }} opacity={0.35 + p.weight * 0.65} />
            {labelled.has(p.id) && (
              <text x={px(p.x)} y={py(p.y) - r - 4} className="map__genre">{p.genre}</text>
            )}
          </g>
        );
      })}
      <text x={x0} y={y0 - 8} className="map__axis">{MUSIC_NODES.length} genres</text>
    </svg>
  );
}

export function MappingMatrix({ stateMap, goal }: { stateMap: StateMusicMap; goal: Goal }) {
  const rows = MUSIC_NODES.map((node) => ({
    node,
    cells: GOALS.map((g) => ({ goal: g, ...mapWeight(stateMap, g, node) })),
  })).sort((a, b) => {
    const aw = a.cells.find((c) => c.goal === goal)?.weight ?? 0;
    const bw = b.cells.find((c) => c.goal === goal)?.weight ?? 0;
    return bw - aw || a.node.genre.localeCompare(b.node.genre);
  });
  return (
    <div className="matrix" role="table" aria-label="State to music weight matrix">
      <div className="matrix__row matrix__row--head">
        <span className="matrix__genre" />
        {GOALS.map((g) => (
          <span key={g} className={`matrix__head ${g === goal ? 'matrix__head--on' : ''}`}>{GOAL_SHORT[g]}</span>
        ))}
      </div>
      {rows.map(({ node, cells }) => (
        <div key={node.id} className="matrix__row">
          <span className="matrix__genre">
            {node.genre}
            {cells.some((c) => c.goal === goal && c.learned) && <i className="matrix__learned" title="learned" />}
          </span>
          {cells.map((c) => (
            <span
              key={c.goal}
              className={`matrix__cell ${c.goal === goal ? 'matrix__cell--on' : ''}`}
              style={{ opacity: 0.08 + c.weight * 0.92 }}
              title={`${node.genre} · ${c.goal} ${c.weight.toFixed(2)}${c.learned ? ` · learned n=${c.n}` : ''}`}
            />
          ))}
        </div>
      ))}
      <p className="fine">Focus · Energize · Relax · Explore</p>
    </div>
  );
}

export function MappingBars({ stateMap, goal, onSelect }: { stateMap: StateMusicMap; goal: Goal; onSelect?: (g: Goal) => void }) {
  const rows = MUSIC_NODES.map((node) => ({ node, ...mapWeight(stateMap, goal, node), base: defaultWeight(node, goal) }))
    .filter((r) => r.base > 0.05 || r.learned)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 7);
  return (
    <div className="mbars">
      {onSelect && (
        <div className="state-pills state-pills--sm">
          {GOALS.map((g) => (
            <button key={g} className={`state-pill ${g === goal ? 'state-pill--on' : ''}`} onClick={() => onSelect(g)}>{g}</button>
          ))}
        </div>
      )}
      {rows.map((r) => (
        <div key={r.node.id} className="mbar">
          <span className="mbar__name">{r.node.genre}</span>
          <div className="mbar__track">
            <i className="mbar__base" style={{ width: `${r.base * 100}%` }} />
            <i className="mbar__fill" style={{ width: `${r.weight * 100}%` }} />
          </div>
          <span className="mbar__val">{r.weight.toFixed(2)}{r.learned ? ` · n${r.n}` : ''}</span>
        </div>
      ))}
      <p className="fine">Solid: learned · faint: default</p>
    </div>
  );
}
