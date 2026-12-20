import type { ChartData } from '../engine/types';

interface Props {
  chart: ChartData;
  color: string;
  width: number;
  height: number;
  ink: string;      // text color
  muted: string;
  track: string;
  bg: string;
  compact?: boolean;
  label: string;    // accessible description
}

// Line chart of estimated 1RM, with an optional "what changed" marker and a dotted forecast.
export function Chart({ chart, color, width, height, ink, muted, track, bg, compact, label }: Props) {
  const pad = { l: 6, r: compact ? 8 : 12, t: compact ? 10 : chart.projection ? 46 : 18, b: compact ? 18 : 22 };
  const xMax = Math.max(chart.xMax, chart.projection?.x ?? 0, 1);
  const ys = chart.points.map((p) => p.y).concat(chart.projection ? [chart.projection.y] : []);
  const yMin = Math.min(...ys), yMax = Math.max(...ys);
  const span = Math.max(1, yMax - yMin);
  const lo = yMin - span * 0.08, hi = yMax + span * 0.06;
  const X = (x: number) => pad.l + (x / xMax) * (width - pad.l - pad.r);
  const Y = (y: number) => pad.t + (1 - (y - lo) / (hi - lo)) * (height - pad.t - pad.b);
  const base = height - pad.b;
  const pts = chart.points.map((p) => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  const first = chart.points[0], last = chart.points[chart.points.length - 1];
  if (!first || !last) return null;
  const fs = compact ? 10 : 11;
  const lastX = X(last.x);

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} style={{ display: 'block', overflow: 'visible' }}>
      <line x1={0} y1={base} x2={width} y2={base} stroke={track} strokeWidth={1} />
      {chart.marker && (
        <g>
          <line x1={X(chart.marker.x)} y1={compact ? pad.t - 6 : Math.max(4, pad.t - 44)} x2={X(chart.marker.x)} y2={base} stroke={muted} strokeWidth={1} strokeDasharray="3 4" />
          {!compact && (() => {
            const mx = X(chart.marker.x);
            const left = mx > width * 0.4;
            const tx = left ? mx - 7 : mx + 7;
            return (
              <text x={tx} y={Math.max(14, pad.t - 30)} fontSize={fs} fill={muted} textAnchor={left ? 'end' : 'start'} fontFamily="Inter, sans-serif">
                {chart.marker.label}
                <tspan x={tx} dy={14} fill={ink} fontWeight={600}>{chart.marker.sub}</tspan>
              </text>
            );
          })()}
        </g>
      )}
      <polygon points={`${X(first.x).toFixed(1)},${base} ${pts} ${lastX.toFixed(1)},${base}`} fill={color} fillOpacity={0.14} />
      <polyline points={pts} fill="none" stroke={color} strokeWidth={compact ? 3 : 4} strokeLinejoin="round" strokeLinecap="round" />
      {chart.projection && (
        <g>
          <line x1={lastX} y1={Y(last.y)} x2={X(chart.projection.x)} y2={Y(chart.projection.y)} stroke={color} strokeWidth={compact ? 2.5 : 3} strokeDasharray="2 7" strokeLinecap="round" />
          <circle cx={X(chart.projection.x)} cy={Y(chart.projection.y)} r={compact ? 4.5 : 6} fill="none" stroke={color} strokeWidth={2.5} />
          {!compact && (
            <text x={width} y={Y(chart.projection.y) - 30} fontSize={fs} fill={muted} textAnchor="end" fontFamily="Inter, sans-serif">
              At this pace
              <tspan x={width} dy={14} fill={ink} fontWeight={600}>{chart.projection.label}</tspan>
            </text>
          )}
        </g>
      )}
      <circle cx={X(first.x)} cy={Y(first.y)} r={compact ? 4 : 5} fill={ink} />
      <circle cx={lastX} cy={Y(last.y)} r={compact ? 5 : 7} fill={color} stroke={bg} strokeWidth={compact ? 2 : 3} />
      <text x={0} y={height - 4} fontSize={fs} fill={muted} fontFamily="Inter, sans-serif">{chart.startLabel}</text>
      <text x={chart.projection ? lastX : width} y={height - 4} fontSize={fs} fill={muted} textAnchor={chart.projection ? 'middle' : 'end'} fontFamily="Inter, sans-serif">{chart.endLabel}</text>
    </svg>
  );
}
