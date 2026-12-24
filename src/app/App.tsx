import { useEffect, useMemo, useRef, useState } from 'react';
import { coach, defaultRange } from '../engine/analyze';
import { recentSampleEnd, sampleHistory } from '../engine/sample';
import type { DateRange } from '../engine/types';
import { CheckIn, RANGES, type RangeKey } from './CheckIn';
import { allowBodyweight, forgetBodyweight } from './consent';
import { disconnect, loadBodyweight, loadHevy, NotConnected, type Loaded } from './data';
import { Logo } from './Logo';
import { DEMOS, FormCheck, type Demo } from './FormCheck';

export function App() {
  const path = window.location.pathname;
  if (path === '/form' || path.startsWith('/form/')) {
    const d = new URLSearchParams(window.location.search).get('demo');
    return <FormCheck demo={DEMOS.includes(d as Demo) ? (d as Demo) : null} />;
  }
  if (path.startsWith('/app')) return <CoachApp demo={new URLSearchParams(window.location.search).has('demo')} />;
  return <Landing />;
}

function rangeFor(key: RangeKey, data: Loaded): DateRange {
  const label = RANGES.find((r) => r.key === key)!.label;
  if (key === 'all') {
    const times = data.workouts.map((w) => +new Date(w.start_time)).filter((t) => !Number.isNaN(t));
    const r = defaultRange(data.workouts, 12);
    if (!times.length) return { ...r, label };
    return { start: new Date(Math.min(...times)), end: new Date(Math.max(...times)), label: 'All time' };
  }
  const weeks = key === '8w' ? 8 : key === '12w' ? 12 : 26;
  return { ...defaultRange(data.workouts, weeks), label: key === '26w' ? '6 months' : `${weeks}-week block` };
}

function CoachApp({ demo }: { demo: boolean }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<{ message: string; connect: boolean } | null>(null);
  const [progress, setProgress] = useState<{ label: string; pct: number }>({ label: 'Connecting to Hevy', pct: 0 });
  const [range, setRange] = useState<RangeKey>('12w');

  useEffect(() => {
    if (demo) {
      setData({ ...sampleHistory(recentSampleEnd()), unit: 'lbs', username: null });
      return;
    }
    loadHevy((label, pct) => setProgress({ label, pct }))
      .then(setData)
      .catch((e: Error) => setError({ message: e.message, connect: e instanceof NotConnected }));
  }, [demo]);

  // Bodyweight comparison: off until the user agrees, and nothing is requested from Hevy before then.
  const [bwState, setBwState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const bwAsk = useRef(0);
  async function bodyweightOn() {
    const ask = ++bwAsk.current;
    setBwState('loading');
    try {
      const measurements = demo ? sampleHistory(recentSampleEnd()).measurements : await loadBodyweight();
      if (ask !== bwAsk.current) return;
      if (!demo) allowBodyweight(data?.username ?? null);
      setData((d) => d && { ...d, measurements });
      setBwState('idle');
    } catch {
      if (ask === bwAsk.current) setBwState('failed');
    }
  }
  function bodyweightOff() {
    bwAsk.current++;
    if (!demo) forgetBodyweight();
    setData((d) => d && { ...d, measurements: null });
    setBwState('idle');
  }

  const result = useMemo(() => (data ? coach({ ...data, measurements: data.measurements ?? [], range: rangeFor(range, data) }) : null), [data, range]);

  if (error) {
    return (
      <div className="screen center-screen">
        <div className="stripe" aria-hidden="true" />
        <h1 className="wordmark big"><Logo height={28} /></h1>
        <p className="lead">{error.message}</p>
        {error.connect ? <a className="primary" href="/auth/login">Connect Hevy</a> : <button className="primary" onClick={() => window.location.reload()}>Try again</button>}
        <a className="link-small" href="/app?demo=1">Try it with sample data</a>
      </div>
    );
  }
  if (!result) {
    return (
      <div className="screen center-screen" aria-busy="true">
        <div className="stripe" aria-hidden="true" />
        <h1 className="wordmark big"><Logo height={28} /></h1>
        <p className="lead" aria-live="polite">{progress.label}…</p>
        <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.pct * 100)}>
          <div style={{ width: `${Math.round(progress.pct * 100)}%` }} />
        </div>
        <p className="fine">Your workouts are analysed here in your browser. ROVYM doesn’t store them.</p>
      </div>
    );
  }
  return (
    <CheckIn
      result={result}
      range={range}
      onRange={setRange}
      demo={demo}
      username={data?.username ?? null}
      bodyweight={{ on: !!data?.measurements, state: bwState, turnOn: () => void bodyweightOn(), turnOff: bodyweightOff }}
      onDisconnect={async () => { await disconnect(); window.location.href = '/'; }}
    />
  );
}

function Landing() {
  const status = new URLSearchParams(window.location.search).get('connect');
  return (
    <div className="landing">
      <div className="stripe" aria-hidden="true" />
      <header className="land-top">
        <div className="wordmark"><Logo height={15} /></div>
        <a className="link-small" href="/app?demo=1">See a sample check-in</a>
      </header>
      <main className="land-main">
        <p className="kicker">STRENGTH, UNDERSTOOD.</p>
        <h1 className="hero">Your Hevy log shows what you did. <span className="volt">ROVYM tells you what to do next.</span></h1>
        <p className="lead">A lifting coach that reads your Hevy log and gives you verdicts, the reasons behind them, and one thing to try for each lift.</p>
        {status === 'declined' && <p className="note">No problem. You can connect any time.</p>}
        {status === 'failed' && <p className="error" role="alert">That didn’t work. Please try connecting again.</p>}
        <div className="cta">
          <a className="primary" href="/auth/login">Connect Hevy</a>
          <a className="secondary" href="/app?demo=1">Try with sample data</a>
        </div>
        <ul className="features">
          <li><b>Verdicts, not just stats.</b> <span className="muted">“Two squat days a week is what’s working,” with the numbers behind it.</span></li>
          <li><b>Honest about stalls.</b> <span className="muted">Flat lifts, grinding sets and recovery patterns, each with a specific fix.</span></li>
          <li><b>One tap to act.</b> <span className="muted">Add a suggested routine straight to Hevy, or share any verdict as a story card.</span></li>
          <li><b>Form check.</b> <span className="muted">Film a set of almost any lift, from squats to lat pulldowns, and get rep-by-rep cues from on-device AI body tracking. Squat, deadlift, shoulder press, lat pulldown and cable row are tested on real footage; other lifts are in beta. A video you film never leaves your phone. <a href="/form?demo=squat">See a sample</a>.</span></li>
        </ul>
        <p className="fine">ROVYM reads your workouts, exercises, routines and profile. It reads your body measurements only if you turn on the bodyweight comparison. It only creates a routine when you tap to add one. Your data is analysed in your browser and isn’t stored. <a href="/privacy.html">Privacy</a> · Not affiliated with Hevy.</p>
      </main>
    </div>
  );
}
