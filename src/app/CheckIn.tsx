import { useEffect, useMemo, useRef, useState } from 'react';
import { toBlob } from 'html-to-image';
import type { Card, CoachResult, RoutineDraft } from '../engine/types';
import { Chart } from './Chart';
import { StoryCard } from './StoryCard';
import { C, TONE } from './theme';
import { createRoutine } from './data';
import { Logo } from './Logo';

export type RangeKey = '8w' | '12w' | '26w' | 'all';
export const RANGES: { key: RangeKey; label: string }[] = [
  { key: '8w', label: 'Last 8 weeks' },
  { key: '12w', label: 'Last 12 weeks' },
  { key: '26w', label: 'Last 6 months' },
  { key: 'all', label: 'Since I started' },
];

interface Props {
  result: CoachResult;
  range: RangeKey;
  onRange: (r: RangeKey) => void;
  demo: boolean;
  username: string | null;
  onDisconnect: () => void;
  bodyweight: Bodyweight;
}

export interface Bodyweight { on: boolean; state: 'idle' | 'loading' | 'failed'; turnOn: () => void; turnOff: () => void }

export function CheckIn({ result, range, onRange, demo, username, onDisconnect, bodyweight }: Props) {
  const [i, setI] = useState(0);
  const [sharing, setSharing] = useState<Card | null>(null);
  const [adding, setAdding] = useState<Card | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const startX = useRef<number | null>(null);
  const n = result.cards.length;
  useEffect(() => { setI(0); }, [result]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t); }, [toast]);
  const go = (k: number) => setI(Math.max(0, Math.min(n - 1, k)));
  const card = result.cards[i];

  return (
    <div className="screen">
      <div className="stripe" aria-hidden="true" />
      <header className="top">
        <div>
          <div className="wordmark"><Logo height={15} /></div>
          <h1 className="title">Your check-in</h1>
          <label className="range">
            <span className="sr-only">Time range</span>
            <select value={range} onChange={(e) => onRange(e.target.value as RangeKey)}>
              {RANGES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
            <span className="range-dates">{result.meta.rangeDates}</span>
          </label>
        </div>
        <div className="top-right">
          <div className="count" aria-live="polite">{i + 1} of {n}</div>
          {demo ? <a className="link-small" href="/">Sample data</a> : <button className="link-small" onClick={onDisconnect}>{username ? `@${username} · ` : ''}Disconnect</button>}
        </div>
      </header>

      <main className="deck">
        <div
          className="viewport"
          role="region"
          aria-roledescription="carousel"
          aria-label="Coaching verdicts. Swipe, or use the arrow keys."
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'ArrowRight') go(i + 1); if (e.key === 'ArrowLeft') go(i - 1); }}
          onPointerDown={(e) => { startX.current = e.clientX; }}
          onPointerUp={(e) => {
            if (startX.current == null) return;
            const dx = e.clientX - startX.current; startX.current = null;
            if (dx < -40) go(i + 1); else if (dx > 40) go(i - 1);
          }}
        >
          <div className="track" style={{ transform: `translateX(${-i * 100}%)` }}>
            {result.cards.map((c, k) => (
              <CardView key={c.id} card={c} hidden={k !== i} onAdd={() => setAdding(c)} demo={demo} />
            ))}
          </div>
        </div>

        <nav className="controls" aria-label="Verdict navigation">
          <button className="round" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous verdict">←</button>
          <div className="dots">
            {result.cards.map((c, k) => (
              <button key={c.id} className="dot-hit" onClick={() => go(k)} aria-label={`Verdict ${k + 1}: ${c.area.toLowerCase()}`} aria-current={k === i}>
                <span className="dot" style={{ width: k === i ? 18 : 6, background: k === i ? C.volt : '#3A453E' }} />
              </button>
            ))}
          </div>
          <button className="round" onClick={() => go(i + 1)} disabled={i === n - 1} aria-label="Next verdict">→</button>
        </nav>
      </main>

      <footer className="bottom">
        <a className="primary" href={demo ? '/form?demo=squat' : '/form'}>Check your form from a video</a>
        <button className="secondary" onClick={() => setSharing(card)}>Share this verdict</button>
        <BodyweightOption {...bodyweight} status={result.meta.bodyweight} demo={demo} />
        <div className="fine">Strength, understood. · From {result.meta.sessions} Hevy sessions{demo ? ' (sample data)' : ''}</div>
      </footer>

      {sharing && <ShareSheet card={sharing} result={result} onClose={() => setSharing(null)} />}
      {adding?.action && (
        <RoutineSheet
          routine={adding.action.routine}
          demo={demo}
          onClose={() => setAdding(null)}
          onDone={(msg) => { setAdding(null); setToast(msg); }}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

/** Asks before ROVYM reads body measurements, says what for, and lets the user change their mind. */
function BodyweightOption({ on, state, turnOn, turnOff, status, demo }: Bodyweight & { status: CoachResult['meta']['bodyweight']; demo: boolean }) {
  return (
    <section className="bw" aria-labelledby="bw-h">
      <h2 id="bw-h" className="bw-title">Strength for your bodyweight <span className="muted">{on ? 'On' : 'Optional'}</span></h2>
      <p className="bw-text" role="status">
        {on
          ? status === 'shown' ? 'Your bodyweight comparison is on the first card. It’s never added to share images.'
            : status === 'flat' ? 'There’s no clear gain for your bodyweight in this range, so there’s nothing to add to your cards.'
            : 'There’s no bodyweight logged in Hevy near both ends of this range, so there’s nothing to compare yet.'
          : 'See how your strength has changed relative to your weight. ROVYM would read your body measurements from Hevy, which can count as health data, and use your weight for this comparison only. It’s analysed in your browser and never stored by ROVYM. You can turn it off at any time.'}
        {demo && on ? ' (Sample data. With your own account, this is off until you turn it on.)' : ''}
      </p>
      {state === 'failed' && <p className="error" role="alert">Couldn’t load your body measurements from Hevy. Please try again.</p>}
      <button className="secondary" onClick={on ? turnOff : turnOn} disabled={state === 'loading'}>
        {state === 'loading' ? 'Reading your weight…' : on ? 'Turn off' : 'I agree, turn it on'}
      </button>
      {!on && <a className="link-small center" href="/privacy">How ROVYM handles your data</a>}
    </section>
  );
}

function CardView({ card, hidden, onAdd, demo }: { card: Card; hidden: boolean; onAdd: () => void; demo: boolean }) {
  const color = TONE[card.tone];
  return (
    <article className="card" aria-hidden={hidden} inert={hidden}>
      <div className="card-head">
        <span className="tag" style={{ background: color }}>{card.tag}</span>
        <span className="area">{card.area}</span>
      </div>
      <h2 className="verdict">{card.head} <span style={{ color }}>{card.hi}</span></h2>
      {card.chart && (
        <div className="mini-chart">
          <Chart chart={card.chart} color={color} width={300} height={92} ink={C.fg} muted={C.muted} track={C.track} bg={C.card} compact label={`${card.area.toLowerCase()} estimated one-rep max over the range`} />
        </div>
      )}
      {card.items?.length ? (
        <ol className="plan">
          {card.items.map((it) => (
            <li key={it.n}><span className="num" style={{ background: TONE[it.tone] }}>{it.n}</span><span><b>{it.b}</b> <span className="muted">{it.t}</span></span></li>
          ))}
        </ol>
      ) : (
        <ul className="evidence">
          {card.evidence.map((e, k) => <li key={k}><b>{e.b}</b> <span className="muted">{e.t}</span></li>)}
        </ul>
      )}
      <div className="try">
        <div className="try-label" style={{ color }}>{card.tryLabel}</div>
        <div className="try-text">{card.tryText}</div>
        {card.action && (
          <button className="secondary" onClick={onAdd} tabIndex={hidden ? -1 : 0}>
            {card.action.label}{demo ? ' (demo)' : ''}
          </button>
        )}
      </div>
    </article>
  );
}

function ShareSheet({ card, result, onClose }: { card: Card; result: CoachResult; onClose: () => void }) {
  const [format, setFormat] = useState<'story' | 'square'>('story');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const scale = useMemo(() => Math.min(0.62, (window.innerWidth - 48) / 540, (window.innerHeight - 260) / (format === 'story' ? 960 : 540)), [format]);

  async function render(): Promise<Blob | null> {
    if (!ref.current) return null;
    await document.fonts?.ready;
    return toBlob(ref.current, { pixelRatio: 2, cacheBust: true });
  }

  async function save() {
    setBusy(true);
    try {
      const blob = await render();
      if (!blob) return;
      const file = new File([blob], `rovym-${card.id}-${format}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'My ROVYM check-in' }).catch(() => {});
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Share this verdict" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-top">
          <div className="seg" role="radiogroup" aria-label="Format">
            <button role="radio" aria-checked={format === 'story'} onClick={() => setFormat('story')}>Story</button>
            <button role="radio" aria-checked={format === 'square'} onClick={() => setFormat('square')}>Square</button>
          </div>
          <button className="link-small" onClick={onClose}>Close</button>
        </div>
        <div className="preview" style={{ width: 540 * scale, height: (format === 'story' ? 960 : 540) * scale }}>
          <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
            <StoryCard ref={ref} card={card} result={result} format={format} />
          </div>
        </div>
        <button className="primary" onClick={save} disabled={busy}>{busy ? 'Making your image…' : 'Save or share image'}</button>
      </div>
    </div>
  );
}

function RoutineSheet({ routine, demo, onClose, onDone }: { routine: RoutineDraft; demo: boolean; onClose: () => void; onDone: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ex = routine.exercises[0];
  async function add() {
    setBusy(true); setError(null);
    const r = await createRoutine(routine);
    setBusy(false);
    if (r.ok) onDone(`Added “${r.title}” to My Routines in Hevy.`);
    else setError(r.message);
  }
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Add a routine to Hevy" onClick={(e) => e.stopPropagation()}>
        <h2 className="sheet-title">Add this routine to Hevy?</h2>
        <div className="routine">
          <div className="routine-name">{routine.title}</div>
          <div className="muted">{ex.pinned_notes[0]?.content}</div>
          <div className="muted small">Goes in My Routines. Nothing else in your account changes.</div>
        </div>
        {error && <div className="error" role="alert">{error}</div>}
        {demo ? (
          <>
            <div className="muted small">This is sample data. Connect your Hevy account to add routines for real.</div>
            <a className="primary" href="/auth/login">Connect Hevy</a>
          </>
        ) : (
          <button className="primary" onClick={add} disabled={busy}>{busy ? 'Adding…' : 'Add to my routines'}</button>
        )}
        <button className="link-small center" onClick={onClose}>Not now</button>
      </div>
    </div>
  );
}
