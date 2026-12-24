import { useEffect, useRef, useState } from 'react';
import { analyzeForm } from '../form/analyze';
import { EXERCISES, isBeta, PATTERN_NAME, patternFor, searchExercises, type Exercise } from '../form/catalog';
import { checkForm, identify, shortlist } from '../form/identify';
import { synthTrack } from '../form/synth';
import { download, FormVideoError, MAX_SECONDS, readPoses, warmUp } from '../form/pose';
import { P, type FormCard, type FormResult, type PoseTrack } from '../form/types';
import { listWorkoutVideos, NotConnected, workoutVideoUrl, type WorkoutVideo } from './data';
import { Logo } from './Logo';
import { C, TONE } from './theme';

type Phase =
  | { k: 'pick' }
  | { k: 'reading'; pct: number; label: string }
  | { k: 'which'; choices: Exercise[]; track: PoseTrack; src: string; credit?: string; again?: boolean }
  | { k: 'result'; result: FormResult; track: PoseTrack; src: string | null; credit?: string }
  | { k: 'error'; message: string; detail?: string };

export type Demo = 'squat' | 'deadlift' | 'squat-front' | 'deadlift-back';
export const DEMOS: Demo[] = ['squat', 'deadlift', 'squat-front', 'deadlift-back'];

export function FormCheck({ demo }: { demo: Demo | null }) {
  /** null = work it out from the video */
  const [chosen, setChosen] = useState<Exercise | null>(null);
  const [phase, setPhase] = useState<Phase>({ k: 'pick' });
  const [videos, setVideos] = useState<WorkoutVideo[] | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [videosFailed, setVideosFailed] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);

  // Demo: a simulated lifter, no video needed.
  useEffect(() => {
    if (!demo) return;
    const track = synthTrack(
      demo === 'squat' ? { lift: 'squat', reps: 5, depth: (r) => (r >= 3 ? -13 : 7), lastRepSlowdown: 1.8, noise: 0.002, seed: 4 }
      : demo === 'squat-front' ? { lift: 'squat', view: 'front', reps: 5, kneeCave: 0.06, noise: 0.002, seed: 5 }
      : demo === 'deadlift-back' ? { lift: 'deadlift', view: 'back', reps: 4, shift: 0.04, noise: 0.002, seed: 6 }
      : { lift: 'deadlift', reps: 4, hipsFirst: 15, noise: 0.002, seed: 9 });
    const lift = demo.startsWith('deadlift') ? 'deadlift' : 'squat';
    setPhase({ k: 'result', result: analyzeForm(track, lift), track, src: null });
  }, [demo]);

  useEffect(() => {
    if (demo) return;
    warmUp();
    listWorkoutVideos()
      .then((v) => { setConnected(true); setVideos(v); })
      .catch((e) => {
        if (e instanceof NotConnected) { setConnected(false); return; }
        setConnected(true); setVideosFailed(true); setVideos([]);
      });
  }, [demo]);

  useEffect(() => () => { abort.current?.abort(); if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); }, []);

  async function check(src: string, o: { as?: Exercise | null; logged?: string[]; credit?: string } = {}) {
    const as = o.as === undefined ? chosen : o.as;
    const credit = o.credit;
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setPhase({ k: 'reading', pct: 0, label: 'Getting ready' });
    try {
      if (!src.startsWith('blob:')) {
        setPhase({ k: 'reading', pct: 0, label: 'Downloading your video' });
        src = await download(src, ctl.signal);
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
        objectUrl.current = src;
      }
      const { track } = await readPoses(src, (pct, label) => setPhase({ k: 'reading', pct, label }), ctl.signal);
      if (as) { setPhase({ k: 'result', result: checkForm(track, as), track, src, credit }); return; }
      const { pick, choices } = shortlist(identify(track), o.logged);
      setPhase(pick
        ? { k: 'result', result: checkForm(track, pick), track, src, credit }
        : { k: 'which', choices, track, src, credit });
    } catch (e) {
      if ((e as Error).name === 'AbortError') { setPhase({ k: 'pick' }); return; }
      console.error('ROVYM form check failed', e);
      setPhase(e instanceof FormVideoError
        ? { k: 'error', message: e.message }
        : { k: 'error', message: 'Something went wrong reading this video. Try another file.', detail: String((e as Error)?.message ?? e).slice(0, 300) });
    }
  }

  function pickFile(f: File | undefined) {
    if (!f) return;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = URL.createObjectURL(f);
    void check(objectUrl.current);
  }

  const back = demo ? '/' : '/app';

  if (phase.k === 'reading') {
    return <Reading pct={phase.pct} label={phase.label} onCancel={() => abort.current?.abort()} />;
  }

  if (phase.k === 'which') {
    const { track, src, credit } = phase;
    return <Which choices={phase.choices} again={!!phase.again} onPick={(ex) => setPhase({ k: 'result', result: checkForm(track, ex), track, src, credit })} onCancel={() => setPhase({ k: 'pick' })} />;
  }

  if (phase.k === 'result') {
    const { track, src, credit } = phase;
    return (
      <FormResultView
        result={phase.result} track={track} src={src} credit={credit} demo={!!demo} onAgain={() => setPhase({ k: 'pick' })}
        onChange={src ? () => {
          const now = phase.result.lift;
          const choices = shortlist(identify(track)).choices.filter((c) => c.pattern !== now);
          setPhase({ k: 'which', choices, track, src, credit, again: true });
        } : undefined}
      />
    );
  }

  return (
    <div className="screen">
      <div className="stripe" aria-hidden="true" />
      <header className="top">
        <div>
          <a className="wordmark" href={back} aria-label="ROVYM home"><Logo height={15} /></a>
          <h1 className="title">Form check</h1>
          <p className="range-dates">Rep-by-rep coaching from a video of your set, for {Math.floor(EXERCISES.length / 10) * 10}+ exercises.</p>
        </div>
      </header>

      <main className="form-pick">
        {phase.k === 'error' && (
          <div className="form-error" role="alert">
            {phase.message}
            {phase.detail && <details><summary>Technical details</summary><code>{phase.detail}</code></details>}
          </div>
        )}

        <section aria-labelledby="video-h">
          <h2 id="video-h" className="form-h">Your video</h2>
          <label className="primary file-pick">
            Record or choose a video
            <input type="file" accept="video/*" className="sr-only" onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <p className="fine left">One set, under {MAX_SECONDS} seconds, with your hands and feet in frame. ROVYM works out the exercise, and asks if two look alike.</p>
          <p className="fine left">Squat, deadlift, shoulder press, lat pulldown and cable row have been tested on real footage. Other lifts are in <b>beta</b>: they’ve only been tested on simulated lifters, so double-check their cues.</p>
        </section>

        <section aria-labelledby="lift-h">
          <h2 id="lift-h" className="form-h">Exercise (optional)</h2>
          {chosen
            ? <div className="ex-chosen"><b>{chosen.name}{isBeta(chosen.pattern, chosen.name) && <Beta />}</b><button className="link-small" onClick={() => setChosen(null)}>Clear</button></div>
            : <ExerciseSearch onPick={setChosen} />}
        </section>

        {connected && (
          <section aria-labelledby="hevy-h">
            <h2 id="hevy-h" className="form-h">Or use a video from Hevy</h2>
            {videos === null ? <p className="fine left">Looking for videos in your workouts…</p>
              : videosFailed ? <p className="fine left">Couldn’t load your Hevy workouts just now.</p>
              : videos.length === 0 ? <p className="fine left">None of your recent Hevy workouts have a video attached.</p>
              : (
                <ul className="vid-list">
                  {videos.slice(0, 12).map((v) => (
                    <li key={`${v.workoutId}-${v.index}`}>
                      <button className="vid" onClick={() => void check(workoutVideoUrl(v), { as: null, logged: v.exercises })}>
                        <img src={workoutVideoUrl(v, true)} alt="" loading="lazy" width={64} height={64} />
                        <span>
                          <b>{v.title}</b>
                          <span className="muted small">{new Date(v.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · {v.exercises.slice(0, 2).join(', ')}{v.exercises.length > 2 ? '…' : ''}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
          </section>
        )}
        {connected === false && <p className="fine left">Connect Hevy on the <a href="/">home page</a> to pick from videos already in your workouts.</p>}

        <section aria-labelledby="sample-h">
          <h2 id="sample-h" className="form-h">No video handy?</h2>
          <div className="sample-row">
            <button className="secondary" onClick={() => void check('/samples/deadlift-usmc.mp4', { as: DEADLIFT, credit: SAMPLE_CREDIT })}>Try a real deadlift</button>
            <button className="secondary" onClick={() => void check('/samples/backsquat-usmc.mp4', { as: SQUAT, credit: SAMPLE_CREDIT })}>Try a real squat</button>
          </div>
          <p className="fine left">Public-domain U.S. Marine Corps training footage: the deadlift from the side, the squat from an angle behind.</p>
        </section>

        <p className="fine left">Your video is checked on this device and is never uploaded or stored. Form cues only: if something hurts, stop and see a professional.</p>
        <p className="fine left">Simulated samples: <a href="/form?demo=squat">squat, side</a> · <a href="/form?demo=squat-front">squat, front</a> · <a href="/form?demo=deadlift">deadlift, side</a> · <a href="/form?demo=deadlift-back">deadlift, back</a></p>
      </main>
    </div>
  );
}

const SQUAT: Exercise = { name: 'Barbell Squat', pattern: 'squat' };
const DEADLIFT: Exercise = { name: 'Deadlift', pattern: 'deadlift' };

/** Marks lifts that haven't been checked against real footage yet. */
function Beta() {
  return <> <span className="beta">Beta</span></>;
}

/** Type a few letters, tap the exercise. Names ROVYM doesn't list still work when it recognises the movement. */
function ExerciseSearch({ onPick }: { onPick: (e: Exercise) => void }) {
  const [q, setQ] = useState('');
  const typed = q.trim();
  const found = typed.length < 2 ? [] : searchExercises(typed).slice(0, 8);
  const pattern = typed.length < 3 || found.length ? null : patternFor(typed);
  return (
    <div className="ex-search">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, e.g. lat pulldown" aria-label="Search exercises" autoComplete="off" enterKeyHint="search" />
      <ul className="ex-list" aria-label="Matching exercises">
        {found.map((e) => <li key={e.name}><button onClick={() => onPick(e)}>{e.name}{isBeta(e.pattern, e.name) && <Beta />}</button></li>)}
        {pattern && <li><button onClick={() => onPick({ name: typed, pattern })}>{typed} <span className="muted small">checked as {PATTERN_NAME[pattern].toLowerCase()}</span></button></li>}
      </ul>
      {typed.length >= 3 && !found.length && !pattern && <p className="fine left" role="status">ROVYM doesn’t coach that one yet. Holds, carries, Olympic lifts and cardio aren’t covered.</p>}
    </div>
  );
}

/** Some exercises trace the same path, so the user settles it. */
function Which({ choices, again, onPick, onCancel }: { choices: Exercise[]; again: boolean; onPick: (e: Exercise) => void; onCancel: () => void }) {
  return (
    <div className="screen">
      <div className="stripe" aria-hidden="true" />
      <header className="top">
        <div>
          <a className="wordmark" href="/app" aria-label="ROVYM home"><Logo height={15} /></a>
          <h1 className="title">{again ? 'Change the exercise' : 'Which exercise is this?'}</h1>
          <p className="range-dates">{again ? 'Your video doesn’t need to be read again.' : choices.length ? 'These look alike to body tracking. The best match is first.' : 'ROVYM couldn’t tell from the movement.'}</p>
        </div>
      </header>
      <main className="form-pick">
        {choices.length > 0 && (
          <ul className="ex-list big" aria-label="Likely exercises">
            {choices.map((c, i) => <li key={c.name}><button className={i === 0 && !again ? 'first' : ''} onClick={() => onPick(c)}>{c.name}{isBeta(c.pattern, c.name) && <Beta />}</button></li>)}
          </ul>
        )}
        <section aria-labelledby="else-h">
          <h2 id="else-h" className="form-h">{choices.length ? 'Something else' : 'Find it'}</h2>
          <ExerciseSearch onPick={onPick} />
        </section>
        <button className="link-small" onClick={onCancel}>Use a different video</button>
      </main>
    </div>
  );
}

const VIEW_NAME = { side: 'side view', angled: 'angled side view', 'three-quarter': 'three-quarter view', front: 'front view', back: 'back view' } as const;

/** What this camera angle could and couldn't check, in plain words. */
function viewFooter(r: FormResult): string {
  if (r.lift !== 'squat' && r.lift !== 'deadlift') return 'Angles are estimates from one camera, give or take about 10°. ROVYM only reports what this view shows. ';
  const spine = r.lift === 'deadlift' ? 'ROVYM can’t see the curve of your spine from joint points, so it doesn’t judge back rounding. ' : '';
  switch (r.view) {
    case 'front':
    case 'back':
      return r.lift === 'deadlift'
        ? `Seen from the ${r.view}, ROVYM checks hips, knees, a tilting bar and side-to-side balance. Film from the side to check bar path and lockout. ${spine}`
        : `Seen from the ${r.view}, ROVYM checks depth, hips, knees and side-to-side balance. Film from the side to check balance over your feet and chest position. `;
    case 'three-quarter':
      return 'Filmed at an angle, ROVYM checks depth, hips and bar speed only. Film from the side, front or back to check more. ' + spine;
    default:
      return 'Angles are estimates from a 2D video, give or take about 5°. ' + spine;
  }
}

const SAMPLE_CREDIT = 'Video: U.S. Marine Corps, via DVIDS (public domain). No endorsement implied.';

function Reading({ pct, label, onCancel }: { pct: number; label: string; onCancel: () => void }) {
  // If nothing changes for a while, say so: slow beats looking frozen.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    const t = window.setTimeout(() => setSlow(true), 20000);
    return () => window.clearTimeout(t);
  }, [pct, label]);
  return (
    <div className="screen center-screen" aria-busy="true">
      <div className="stripe" aria-hidden="true" />
      <h1 className="wordmark big"><Logo height={28} /></h1>
      <p className="lead" aria-live="polite">{label}…</p>
      <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)}>
        <div style={{ width: `${Math.round(pct * 100)}%` }} />
      </div>
      {slow && <p className="fine" role="status">This step is taking longer than usual. Big 4K videos are slow to read; a 1080p recording is much faster.</p>}
      <p className="fine">Your video is checked here on your device. It isn’t uploaded or stored.</p>
      <button className="link-small" onClick={onCancel}>Cancel</button>
    </div>
  );
}

function FormResultView({ result, track, src, credit, demo, onAgain, onChange }: { result: FormResult; track: PoseTrack; src: string | null; credit?: string; demo: boolean; onAgain: () => void; onChange?: () => void }) {
  const [i, setI] = useState(0);
  const [focus, setFocus] = useState<FormCard | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const startX = useRef<number | null>(null);
  const clock = useRef(0);
  const n = result.cards.length;
  const go = (k: number) => setI(Math.max(0, Math.min(n - 1, k)));
  const duration = track.frames.length ? track.frames[track.frames.length - 1].t : 0;

  const playerRef = useRef<HTMLDivElement>(null);
  const seekTo = (t: number) => {
    clock.current = t;
    const v = videoRef.current;
    if (v) { v.pause(); v.currentTime = t; }
    // Bring the video into view so the jump is visible on a phone.
    playerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  // Draw the skeleton for the current moment over the video (or on its own, for the demo).
  useEffect(() => {
    let raf = 0, last = performance.now();
    const draw = () => {
      const now = performance.now();
      const v = videoRef.current;
      if (v) clock.current = v.currentTime;
      else { clock.current = (clock.current + (now - last) / 1000) % Math.max(0.1, duration); }
      last = now;
      const cv = canvasRef.current;
      // From the side, the near side is highlighted; facing the camera, both sides are.
      const both = result.view === 'front' || result.view === 'back' || result.view === 'three-quarter';
      if (cv) drawSkeleton(cv, track, clock.current, both ? 'both' : result.side, !v);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [track, result.side, result.view, duration]);

  const aspect = track.width / track.height;
  const card = result.cards[i];
  const beta = isBeta(result.lift, result.name);

  return (
    <div className="screen">
      <div className="stripe" aria-hidden="true" />
      <header className="top">
        <div>
          <a className="wordmark" href={demo ? '/' : '/app'} aria-label="ROVYM home"><Logo height={15} /></a>
          <h1 className="title">{result.name ?? PATTERN_NAME[result.lift]}{beta && <Beta />}</h1>
          <span className="range-dates">{result.ok ? `${result.reps.length} rep${result.reps.length === 1 ? '' : 's'} found` : "Couldn't judge this one"}{result.ok && result.view ? ` · ${VIEW_NAME[result.view]}` : ''}{demo ? ' · sample' : ''}</span>
          {onChange && <button className="link-small ex-change" onClick={onChange}>Wrong exercise? Change it</button>}
        </div>
        <div className="top-right">
          <div className="count" aria-live="polite">{i + 1} of {n}</div>
          <button className="link-small" onClick={demo ? () => { window.location.href = '/form'; } : onAgain}>{demo ? 'Try your own' : 'Check another'}</button>
        </div>
      </header>

      <div ref={playerRef} className="player" style={{ width: `min(100% - 48px, ${(42 * aspect).toFixed(2)}dvh)`, aspectRatio: `${track.width} / ${track.height}` }}>
        {src && <video ref={videoRef} src={src} playsInline muted controls preload="auto" aria-label="Your set" />}
        <canvas ref={canvasRef} aria-hidden="true" />
      </div>
      {result.ok && (
        <div className="reps" role="group" aria-label="Jump to a rep">
          {result.reps.map((r) => (
            <button key={r.rep} className="rep-chip" onClick={() => seekTo(r.bottom)}>Rep {r.rep}</button>
          ))}
        </div>
      )}

      <main className="deck form-deck">
        <div
          className="viewport"
          role="region"
          aria-roledescription="carousel"
          aria-label="Form verdicts. Swipe, or use the arrow keys."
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
              <FormCardView key={c.id} card={c} hidden={k !== i} focused={focus?.id === c.id} onShow={() => { if (c.at) { setFocus(c); seekTo(c.at.t); } }} />
            ))}
          </div>
        </div>
        {n > 1 && (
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
        )}
      </main>

      <footer className="bottom">
        {!result.ok && <button className="primary" onClick={demo ? () => { window.location.href = '/form'; } : onAgain}>Try another video</button>}
        <div className="fine">
          {result.ok && beta ? 'Beta: this lift has only been tested on simulated lifters, so double-check these cues. ' : ''}
          {result.ok ? viewFooter(result) : ''}
          {demo ? 'Sample: a simulated lifter, not a real video.' : credit ? credit : 'Your video was checked on this device.'}
          {card?.tone === 'watch' ? ' Form cues only: if something hurts, stop and see a professional.' : ''}
        </div>
      </footer>
    </div>
  );
}

function FormCardView({ card, hidden, focused, onShow }: { card: FormCard; hidden: boolean; focused: boolean; onShow: () => void }) {
  const color = TONE[card.tone];
  return (
    <article className="card" aria-hidden={hidden} inert={hidden}>
      <div className="card-head">
        <span className="tag" style={{ background: color }}>{card.tag}</span>
        <span className="area">{card.area}</span>
      </div>
      <h2 className="verdict">{card.head} {card.hi && <span style={{ color }}>{card.hi}</span>}</h2>
      <ul className="evidence">
        {card.evidence.map((e, k) => <li key={k}><b>{e.b}</b> <span className="muted">{e.t}</span></li>)}
      </ul>
      <div className="try">
        <div className="try-label" style={{ color }}>{card.tryLabel}</div>
        <div className="try-text">{card.tryText}</div>
        {card.at && (
          <button className="secondary" onClick={onShow} tabIndex={hidden ? -1 : 0} aria-describedby={focused ? `paused-${card.id}` : undefined}>
            {card.tone === 'working' ? `See it in rep ${card.at.rep}` : `Show me rep ${card.at.rep}`}
          </button>
        )}
        {card.at && focused && (
          <div className="paused-note" id={`paused-${card.id}`} role="status">Video paused at that moment, above. Press play to watch from there.</div>
        )}
      </div>
    </article>
  );
}

const BONES: [number, number][] = [
  [P.lShoulder, P.rShoulder], [P.lHip, P.rHip],
  [P.lShoulder, P.lElbow], [P.lElbow, P.lWrist], [P.lShoulder, P.lHip], [P.lHip, P.lKnee], [P.lKnee, P.lAnkle], [P.lAnkle, P.lHeel], [P.lHeel, P.lToe], [P.lAnkle, P.lToe],
  [P.rShoulder, P.rElbow], [P.rElbow, P.rWrist], [P.rShoulder, P.rHip], [P.rHip, P.rKnee], [P.rKnee, P.rAnkle], [P.rAnkle, P.rHeel], [P.rHeel, P.rToe], [P.rAnkle, P.rToe],
];
const LEFT = new Set<number>([P.lShoulder, P.lElbow, P.lWrist, P.lHip, P.lKnee, P.lAnkle, P.lHeel, P.lToe]);

function drawSkeleton(cv: HTMLCanvasElement, track: PoseTrack, t: number, side: 'left' | 'right' | 'both', solo: boolean) {
  const r = cv.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const g = cv.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, w, h);
  if (solo) {
    g.fillStyle = C.card;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = C.track;
    g.lineWidth = 2 * dpr;
    g.beginPath(); g.moveTo(0, h * 0.905); g.lineTo(w, h * 0.905); g.stroke();
  }
  const f = nearest(track, t);
  if (!f?.pts) return;
  const near = (i: number) => side === 'both' || (side === 'left') === LEFT.has(i);
  for (const pass of [false, true]) {
    for (const [a, b] of BONES) {
      const isNear = near(a) && near(b);
      if (isNear !== pass) continue;
      const p = f.pts[a], q = f.pts[b];
      if (!p || !q || p.v < 0.35 || q.v < 0.35) continue;
      g.strokeStyle = isNear ? C.volt : 'rgba(242,245,240,0.45)';
      g.lineWidth = (isNear ? 5 : 3) * dpr;
      g.lineCap = 'round';
      g.beginPath(); g.moveTo(p.x * w, p.y * h); g.lineTo(q.x * w, q.y * h); g.stroke();
    }
  }
  for (const i of [P.lShoulder, P.rShoulder, P.lHip, P.rHip, P.lKnee, P.rKnee, P.lAnkle, P.rAnkle, P.lWrist, P.rWrist]) {
    const p = f.pts[i];
    if (!p || p.v < 0.35 || !near(i)) continue;
    g.fillStyle = C.bg;
    g.strokeStyle = C.volt;
    g.lineWidth = 3 * dpr;
    g.beginPath(); g.arc(p.x * w, p.y * h, 6 * dpr, 0, Math.PI * 2); g.fill(); g.stroke();
  }
  if (solo) {
    const nose = f.pts[P.nose];
    if (nose && nose.v > 0.35) { g.fillStyle = C.fg; g.beginPath(); g.arc(nose.x * w, nose.y * h, 14 * dpr, 0, Math.PI * 2); g.fill(); }
  }
}

function nearest(track: PoseTrack, t: number) {
  const fr = track.frames;
  if (!fr.length) return null;
  let lo = 0, hi = fr.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (fr[m].t < t) lo = m; else hi = m; }
  return Math.abs(fr[lo].t - t) <= Math.abs(fr[hi].t - t) ? fr[lo] : fr[hi];
}

