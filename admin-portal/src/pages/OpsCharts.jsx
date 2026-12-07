import { useState } from 'react';
import { compactTick, dayLabel, formatCount, niceTicks } from './opsModel.js';

function geometry(length) {
  const width = 640;
  const height = 196;
  const left = 36;
  const right = 8;
  const top = 12;
  const bottom = 22;
  return { width, height, left, right, top, bottom, innerWidth: width - left - right, innerHeight: height - top - bottom, length };
}

function xAt(box, index) {
  if (box.length <= 1) return box.left + box.innerWidth / 2;
  return box.left + (index + 0.5) * (box.innerWidth / box.length);
}

export function StrandChart({ days, prior, onInspect }) {
  const [focus, setFocus] = useState(days.length - 1);
  const [hot, setHot] = useState(false);
  const box = geometry(days.length);
  const max = Math.max(1, ...days.map((day) => day.count), ...prior.map((day) => day.count));
  const ticks = niceTicks(max);
  const topTick = ticks[ticks.length - 1] || 1;
  const yAt = (value) => box.top + box.innerHeight - (value / topTick) * box.innerHeight;
  const barWidth = Math.max(2, Math.min(18, (box.innerWidth / Math.max(days.length, 1)) * 0.55));
  const priorPoints = prior.map((day, index) => `${xAt(box, index)},${yAt(day.count)}`).join(' ');
  const labelStep = days.length > 40 ? 15 : days.length > 10 ? 5 : 1;
  const active = days[focus];
  if (!days.length) return <p className="ops-empty">No line series for this range.</p>;
  return <div className="ops-plot">
    <svg viewBox={`0 0 ${box.width} ${box.height}`} role="img" tabIndex={0}
      aria-label={`New lines by day. ${formatCount(days.reduce((sum, day) => sum + day.count, 0))} in this window.`}
      onMouseEnter={() => setHot(true)} onMouseLeave={() => setHot(false)}
      onFocus={() => setHot(true)} onBlur={() => setHot(false)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') { event.preventDefault(); setFocus((index) => Math.min(days.length - 1, index + 1)); }
        if (event.key === 'ArrowLeft') { event.preventDefault(); setFocus((index) => Math.max(0, index - 1)); }
        if (event.key === 'Enter' && active) onInspect?.(active);
      }}>
      {ticks.map((tick) => <g key={tick}>
        <line x1={box.left} x2={box.width - box.right} y1={yAt(tick)} y2={yAt(tick)} className="ops-grid"/>
        <text x={box.left - 6} y={yAt(tick) + 3} className="ops-axis" textAnchor="end">{compactTick(tick)}</text>
      </g>)}
      {priorPoints && <polyline points={priorPoints} className="ops-prior"/>}
      {days.map((day, index) => {
        const height = Math.max(day.count ? 2 : 0, ((box.innerHeight * day.count) / topTick));
        const x = xAt(box, index) - barWidth / 2;
        return <rect key={day.date} x={x} y={yAt(day.count)} width={barWidth} height={height} rx={barWidth > 6 ? 2 : 0}
          className={day.partial ? 'ops-bar ops-bar-partial' : 'ops-bar'}
          data-focus={index === focus ? 'true' : 'false'}
          onMouseEnter={() => setFocus(index)}
          onClick={() => { setFocus(index); onInspect?.(day); }}/>;
      })}
      {hot && active && <rect x={xAt(box, focus) - barWidth / 2 - 3} y={box.top} width={barWidth + 6} height={box.innerHeight} className="ops-bar-focus" rx="3"/>}
      {days.map((day, index) => index % labelStep === 0 || index === days.length - 1
        ? <text key={day.date} x={xAt(box, index)} y={box.height - 4} className="ops-axis" textAnchor="middle">{dayLabel(day.date)}</text>
        : null)}
    </svg>
    {hot && active && <p className="ops-tip" style={{ left: `${Math.min(86, Math.max(14, (xAt(box, focus) / box.width) * 100))}%` }}>
      <strong>{formatCount(active.count)}</strong>
      <span>{dayLabel(active.date)}{active.partial ? ' today' : ''}</span>
      {prior[focus] != null && <span>Prior {formatCount(prior[focus].count)}</span>}
    </p>}
  </div>;
}
