import type { SensorSnapshot } from '../agent/types';

interface Metric {
  key: keyof SensorSnapshot;
  label: string;
  unit: string;
  digits?: number;
}

const METRICS: Metric[] = [
  { key: 'heartRateBpm', label: 'heart rate', unit: 'bpm' },
  { key: 'cadence', label: 'cadence', unit: 'spm' },
  { key: 'motionRms', label: 'motion rms', unit: 'm/s²', digits: 2 },
  { key: 'noiseDb', label: 'noise', unit: 'dBFS', digits: 0 },
  { key: 'lightLux', label: 'light', unit: 'lx' },
  { key: 'speedMps', label: 'speed', unit: 'm/s', digits: 2 },
  { key: 'steps', label: 'steps', unit: '' },
  { key: 'distanceM', label: 'distance', unit: 'm', digits: 0 },
  { key: 'gyroDps', label: 'gyro', unit: '°/s', digits: 1 },
  { key: 'accelX', label: 'accel x', unit: 'm/s²', digits: 2 },
  { key: 'accelY', label: 'accel y', unit: 'm/s²', digits: 2 },
  { key: 'accelZ', label: 'accel z', unit: 'm/s²', digits: 2 },
  { key: 'headingDeg', label: 'heading', unit: '°' },
  { key: 'pressureHpa', label: 'pressure', unit: 'hPa', digits: 0 },
  { key: 'temperatureC', label: 'temp', unit: '°C', digits: 1 },
  { key: 'batteryPct', label: 'battery', unit: '%', digits: 0 },
];

function Spark({ values, digits }: { values: number[]; digits: number }) {
  if (values.length < 2) return <svg className="spark" viewBox="0 0 100 26" aria-hidden />;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${24 - ((v - lo) / span) * 20}`).join(' ');
  const last = values[values.length - 1];
  return (
    <svg className="spark" viewBox="0 0 100 26" aria-hidden>
      <polyline points={pts} className="spark__line" />
      <circle cx="100" cy={24 - ((last - lo) / span) * 20} r="1.8" className="spark__dot" />
      <text x="0" y="8" className="spark__range">{hi.toFixed(digits)}</text>
    </svg>
  );
}

export function SensorStreams({ feed }: { feed: SensorSnapshot[] }) {
  return (
    <div className="streams">
      {METRICS.map((m) => {
        const values = feed.map((s) => s[m.key]).filter((v): v is number => typeof v === 'number').slice(-45);
        const last = values[values.length - 1];
        const digits = m.digits ?? 0;
        return (
          <div key={m.key} className="stream">
            <span className="stream__label">{m.label}</span>
            <Spark values={values} digits={digits} />
            <span className="stream__val">
              {last === undefined ? '—' : last.toFixed(digits)}
              <em>{m.unit}</em>
            </span>
          </div>
        );
      })}
    </div>
  );
}
