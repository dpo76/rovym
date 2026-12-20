import { forwardRef } from 'react';
import type { Card, CoachResult } from '../engine/types';
import { Chart } from './Chart';
import { C, TONE } from './theme';

interface Props {
  card: Card;
  result: CoachResult;
  format: 'story' | 'square';
}

const SECTION: Record<string, string> = {
  working: 'WHY IT WORKED', stalled: 'WHAT I SEE', watch: 'WHAT I SEE', pattern: 'THE EVIDENCE', plan: 'THE PLAN', info: 'WHY',
};

function Honeycomb({ id }: { id: string }) {
  return (
    <svg aria-hidden="true" width="100%" height="100%" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', WebkitMaskImage: 'linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.6) 25%, transparent 52%)', maskImage: 'linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.6) 25%, transparent 52%)' }}>
      <defs>
        <pattern id={id} width="20.78" height="36" patternUnits="userSpaceOnUse">
          <path d="M10.39 0 L20.78 6 L20.78 18 L10.39 24 L0 18 L0 6 Z M10.39 24 V36" fill="none" stroke={C.fg} strokeOpacity={0.07} strokeWidth={1} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

// The shareable card, drawn at 540 px wide and exported at 2x (1080 px).
export const StoryCard = forwardRef<HTMLDivElement, Props>(function StoryCard({ card, result, format }, ref) {
  const color = TONE[card.tone];
  const story = format === 'story';
  const W = 540, H = story ? 960 : 540;
  const share = result.share;
  const isTop = card.tone === 'working' && share;
  const sub = isTop ? share!.sub : card.evidence[0] ? `${card.evidence[0].b} ${card.evidence[0].t}` : '';
  const reasons = card.items?.length
    ? card.items.map((i) => ({ b: i.b, t: i.t }))
    : (isTop ? share!.reasons : card.evidence.slice(1)).slice(0, story ? 2 : 1);
  const box = isTop && share!.watch ? share!.watch : { b: `${card.tryLabel.charAt(0)}${card.tryLabel.slice(1).toLowerCase()}:`, t: card.tryText };
  const lift = card.area === 'RECOVERY' || card.area === 'YOUR PLAN' || card.area === 'YOUR DATA' ? card.area.charAt(0) + card.area.slice(1).toLowerCase() : card.area.replace(/\s*\(.*\)/, '').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

  return (
    <div ref={ref} style={{ width: W, height: H, boxSizing: 'border-box', padding: story ? '42px 40px 34px' : '30px 32px 24px', background: C.bg, color: C.fg, fontFamily: 'Inter, sans-serif', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', position: 'relative', overflow: 'hidden', isolation: 'isolate' }}>
      <Honeycomb id={`hex-${card.id}-${format}`} />
      <div aria-hidden="true" style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 5, background: C.volt }} />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'relative' }}>
        <div>
          <div style={{ fontFamily: 'Geist, sans-serif', fontWeight: 700, fontSize: story ? 18 : 15, letterSpacing: '0.22em' }}>ROVYM</div>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>{lift} · {result.meta.rangeDates}</div>
        </div>
        <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: '0.08em', color: C.onVolt, background: C.volt, padding: '4px 9px', borderRadius: 999 }}>{result.meta.rangeLabel.toUpperCase()}</div>
      </div>

      <div style={{ position: 'relative' }}>
        <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: '0.1em', color: C.muted }}>THE VERDICT</div>
        <div style={{ fontFamily: 'Geist, sans-serif', fontWeight: 700, fontSize: story ? 38 : 30, lineHeight: 1.08, letterSpacing: '-0.025em', marginTop: 8 }}>
          {card.head} <span style={{ color }}>{card.hi}</span>
        </div>
        {story && sub && <div style={{ fontSize: 15, color: C.muted, marginTop: 10, lineHeight: 1.4 }}>{sub}</div>}
      </div>

      {card.chart && (
        <div style={{ position: 'relative' }}>
          <Chart chart={card.chart} color={color} width={story ? 460 : 476} height={story ? 196 : 130} ink={C.fg} muted={C.muted} track={C.track} bg={C.bg} compact={!story} label={`${lift} estimated one-rep max over the range`} />
        </div>
      )}

      {reasons.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {story && <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: '0.1em', color: C.muted }}>{SECTION[card.tone]}</div>}
          {reasons.map((r, i) => (
            <div key={i} style={{ display: 'flex', gap: 12 }}>
              <div style={{ flex: 'none', width: 22, height: 22, borderRadius: 6, background: color, color: C.onVolt, fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</div>
              <div style={{ fontSize: 14, lineHeight: 1.4 }}><span style={{ fontWeight: 600 }}>{r.b}</span> <span style={{ color: C.muted }}>{r.t}</span></div>
            </div>
          ))}
        </div>
      )}

      {story && (
        <div style={{ display: 'flex', gap: 12, background: C.card, borderRadius: 14, padding: '14px 16px' }}>
          <div style={{ flex: 'none', width: 22, height: 22, borderRadius: '50%', border: `2px solid ${isTop ? TONE.stalled : color}`, color: isTop ? TONE.stalled : color, fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box' }}>{isTop ? '!' : '→'}</div>
          <div style={{ fontSize: 14, lineHeight: 1.4 }}><span style={{ fontWeight: 600 }}>{box.b}</span> <span style={{ color: C.muted }}>{box.t}</span></div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: C.muted }}>
        <span>Strength, understood. · {result.meta.sessions} Hevy sessions</span>
        <span style={{ color: C.fg, fontWeight: 600, textDecoration: 'underline', textDecorationColor: C.volt, textUnderlineOffset: 3 }}>rovym.app</span>
      </div>
    </div>
  );
});
