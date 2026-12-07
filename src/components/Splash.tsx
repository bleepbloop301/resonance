import { useEffect, useState } from 'react';

// Opening screen: "Built with Qoder" on black, fading out so it is gone 3 s after load.
export function Splash() {
  const [phase, setPhase] = useState<'show' | 'fade' | 'gone'>('show');
  useEffect(() => {
    const fade = window.setTimeout(() => setPhase('fade'), 2200);
    const gone = window.setTimeout(() => setPhase('gone'), 3000);
    return () => { window.clearTimeout(fade); window.clearTimeout(gone); };
  }, []);
  if (phase === 'gone') return null;
  return (
    <div className={`splash ${phase === 'fade' ? 'is-fading' : ''}`} role="presentation" onClick={() => setPhase('gone')}>
      <img className="splash__logo" src="/qoder-logo.svg" alt="Qoder" />
      <p className="splash__text">Built with <b>Qoder</b></p>
    </div>
  );
}
