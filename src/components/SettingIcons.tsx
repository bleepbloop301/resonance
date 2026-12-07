import type { Activity, NoiseBand } from '../agent/types';

// Small animated pictograms for the simulated setting: who (still / walking / running),
// where (indoors / outdoors) and how loud. Pedestrian figures follow the crossing-signal style.

function Figure({ activity }: { activity: Activity }) {
  if (activity === 'unknown') {
    return <svg viewBox="0 0 24 24" className="picto picto--unknown"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17.2v.1" /></svg>;
  }
  if (activity === 'still') {
    return (
      <svg viewBox="0 0 24 24" className="picto picto--still">
        <g className="picto__breathe">
          <circle cx="12" cy="4" r="2.2" className="fill" />
          <path d="M12 7.5v7M12 9l-3 4.5M12 9l3 4.5M12 14.5l-2 7M12 14.5l2 7" />
        </g>
      </svg>
    );
  }
  const run = activity === 'run';
  return (
    <svg viewBox="0 0 24 24" className={`picto picto--${activity}`}>
      <g className="picto__body" transform={run ? 'rotate(12 12 12)' : undefined}>
        <circle cx="12.5" cy="3.8" r="2.2" className="fill" />
        <path d="M12 7.2 11.4 14" />
        <path className="picto__limb picto__arm-a" d="M12 8.6 9.2 12.6" />
        <path className="picto__limb picto__arm-b" d="M12 8.6 14.8 12.6" />
        <path className="picto__limb picto__leg-a" d="M11.4 14 9.2 21.2" />
        <path className="picto__limb picto__leg-b" d="M11.4 14 13.8 21.2" />
      </g>
    </svg>
  );
}

function Place({ indoors }: { indoors: boolean }) {
  return indoors ? (
    <svg viewBox="0 0 24 24" className="picto picto--indoors">
      <path d="M3.5 11 12 4l8.5 7M5.5 9.5V20h13V9.5" />
      <rect x="10" y="12.5" width="4" height="4" className="picto__window" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className="picto picto--outdoors">
      <g className="picto__sun"><circle cx="17.5" cy="6.5" r="2.4" /><path d="M17.5 2v1.2M17.5 9.8V11M13 6.5h1.2M20.8 6.5H22" /></g>
      <g className="picto__tree"><path d="M7 21v-6" /><path d="M7 4.5c-2.6 2.6-4 5.4-2.6 8.2 1 1.9 4.2 1.9 5.2 0C11 9.9 9.6 7.1 7 4.5Z" /></g>
      <path d="M2 21h20" />
    </svg>
  );
}

function Sound({ band }: { band: NoiseBand }) {
  const waves = { silent: 0, quiet: 1, moderate: 2, loud: 3 }[band];
  return (
    <svg viewBox="0 0 24 24" className={`picto picto--sound picto--${band}`}>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" className="fill" />
      {waves === 0 && <path d="m16 9.5 5 5M21 9.5l-5 5" />}
      {waves >= 1 && <path className="picto__wave w1" d="M15.2 9.6a3.4 3.4 0 0 1 0 4.8" />}
      {waves >= 2 && <path className="picto__wave w2" d="M17.6 7.4a6.6 6.6 0 0 1 0 9.2" />}
      {waves >= 3 && <path className="picto__wave w3" d="M20 5.2a9.8 9.8 0 0 1 0 13.6" />}
    </svg>
  );
}

const ACTIVITY: Record<Activity, string> = { unknown: 'Activity unclear', still: 'Still', walk: 'Walking', run: 'Running' };
const NOISE: Record<NoiseBand, string> = { silent: 'silent', quiet: 'quiet', moderate: 'some noise', loud: 'loud' };

export function SettingIcons({ activity, noiseBand, locationLabel }: { activity: Activity; noiseBand: NoiseBand; locationLabel?: string }) {
  const place = locationLabel?.replace(/^simulated\s+/, '');
  return (
    <ul className="setting-icons" aria-hidden="true">
      <li><Figure activity={activity} /><span>{ACTIVITY[activity]}</span></li>
      {place && <li><Place indoors={place === 'indoors'} /><span>{place}</span></li>}
      <li><Sound band={noiseBand} /><span>{NOISE[noiseBand]}</span></li>
    </ul>
  );
}
