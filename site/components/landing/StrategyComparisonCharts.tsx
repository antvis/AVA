import { plotColors as colors, type ComparisonChart } from './analysisStrategyExamples';
import { Callouts, type ChartNote } from './StrategyChartNotes';

const signed = (v: number) => (v < 0 ? '−' : v > 0 ? '+' : '') + Math.abs(v);

export default function StrategyComparisonCharts({
  chart,
  notes,
  label,
  gradient,
}: {
  chart: ComparisonChart;
  notes: ChartNote[];
  label: (key: string) => string;
  gradient: string;
}) {
  if (chart.type === 'variance') {
    const deltas = chart.current.map((value, i) => value - chart.previous[i]);
    const [min, max] = chart.domain;
    const y = (v: number) => 102 + ((max - v) / (max - min)) * 84;
    const x = (i: number) => 54 + ((i + 0.5) * 446) / deltas.length;
    const bar = Math.min(58, 270 / deltas.length);
    const color = (v: number) => (v < 0 ? colors.pink : colors.mint);
    const levelMin = Math.floor(Math.min(...chart.previous, ...chart.current) / 10) * 10;
    const levelMax = Math.ceil(Math.max(...chart.previous, ...chart.current) / 10) * 10;
    const levelY = (v: number) => 78 - ((v - levelMin) / (levelMax - levelMin || 1)) * 59;
    const path = (values: number[]) => values.map((v, i) => `${x(i)},${levelY(v)}`);
    const priorPath = path(chart.previous);
    const currentPath = path(chart.current);
    return (
      <>
        {[levelMin, levelMax].map((v) => (
          <g key={v}>
            <path className="strategy-grid-line" d={`M52 ${levelY(v)}H509`} />
            <text x="42" y={levelY(v) + 4} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        <polygon points={[...priorPath, ...currentPath.slice().reverse()].join(' ')} fill={colors.blue} opacity=".15" />
        {[priorPath, currentPath].map((points, index) => {
          const tone = index ? colors.blue : colors.violet;
          const values = index ? chart.current : chart.previous;
          const end = values.length - 1;
          return (
            <g key={index} color={tone}>
              <polyline
                className="[stroke-linecap:round] motion-safe:group-data-[presented=true]/strategy:animate-strategy-trace motion-safe:group-data-[presented=true]/strategy:[stroke-dasharray:1]"
                points={points.join(' ')}
                pathLength="1"
                fill="none"
                stroke="currentColor"
                strokeWidth={index ? 2.6 : 1.7}
              />
              {values.map((v, i) => (
                <circle
                  key={i}
                  className="[--strategy-start-scale:0.2] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
                  cx={x(i)}
                  cy={levelY(v)}
                  r={i === end ? 3.6 : 2.1}
                  fill={tone}
                />
              ))}
              <text className="strategy-value-label" x={x(end) + 8} y={levelY(values[end]) + 4}>
                {values[end]}
              </text>
            </g>
          );
        })}
        {[min, min / 2, 0].map((v) => (
          <g key={v}>
            <path className={v === 0 ? 'strategy-zero-line' : 'strategy-grid-line'} d={`M52 ${y(v)}H509`} />
            <text x="42" y={y(v) + 4} textAnchor="end">
              {signed(v)}
            </text>
          </g>
        ))}
        {deltas.map((v, i) => (
          <g key={chart.labels[i]}>
            <g
              className="[--strategy-start-scale:1,0.01] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
              style={{ transformOrigin: v < 0 ? 'center top' : 'center bottom', animationDelay: `${i * 58}ms` }}
            >
              <rect
                x={x(i) - bar / 2}
                y={Math.min(y(v), y(0))}
                width={bar}
                height={Math.abs(y(v) - y(0))}
                rx="3"
                fill={`url(#${gradient}-${v < 0 ? 'loss' : 'gain'})`}
                opacity={notes.some((n) => n.mark[0] === i) ? 1 : 0.58}
              />
              <path d={`M${x(i) - bar / 2 + 2} ${y(v)}h${bar - 4}`} stroke={color(v)} strokeWidth="2" />
            </g>
            <text
              className="strategy-value-label"
              x={x(i)}
              y={y(v) + (v < 0 ? 22 : -12)}
              textAnchor="middle"
              style={{ color: color(v) }}
            >
              {signed(v)}
            </text>
            <text x={x(i)} y="216" textAnchor="middle">
              {label(chart.labels[i])}
            </text>
          </g>
        ))}
        <Callouts notes={notes} point={(i) => [x(i), y(deltas[i]), color(deltas[i])]} />
      </>
    );
  }

  if (chart.type === 'composition') {
    const start = 118,
      width = 376;
    const y = (i: number) => 58 + i * 77;
    const split = (i: number) => start + (width * chart.shares[i]) / 100;
    return (
      <>
        <path
          d={`M${split(0)} ${y(0) + 14}L${split(1)} ${y(1) - 14}`}
          stroke={colors.mint}
          opacity=".5"
          strokeDasharray="3 4"
        />
        {chart.shares.map((v, i) => (
          <g key={chart.labels[i]}>
            <text x={start - 14} y={y(i) + 4} textAnchor="end">
              {label(chart.labels[i])}
            </text>
            <rect x={start} y={y(i) - 13} width={width} height="26" rx="3" fill={colors.violet} fillOpacity=".42" />
            <rect
              className="[--strategy-start-scale:0.01,1] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
              x={start}
              y={y(i) - 13}
              width={(width * v) / 100}
              height="26"
              rx="3"
              fill={colors.mint}
              fillOpacity=".75"
              style={{ transformOrigin: 'left center' }}
            />
            <path d={`M${split(i)} ${y(i) - 15}v30`} stroke={colors.mint} strokeWidth="2" />
            <text x={start} y={y(i) + 34}>
              {v}%
            </text>
            <text x={start + width} y={y(i) + 34} textAnchor="end">
              {Number((100 - v).toFixed(1))}%
            </text>
          </g>
        ))}
        <Callouts
          notes={notes}
          point={(i, part) => [
            part ? (split(i) + start + width) / 2 : (start + split(i)) / 2,
            y(i),
            part ? colors.violet : colors.mint,
          ]}
        />
      </>
    );
  }

  if (chart.type === 'bullet' || chart.type === 'dot') {
    const bullet = chart.type === 'bullet';
    const [min, max] = bullet ? [0, chart.limit] : chart.domain;
    const ref = bullet ? chart.target : chart.reference,
      suffix = bullet ? chart.suffix : '';
    const x = (v: number) => 140 + ((v - min) / (max - min)) * 332;
    const y = (i: number) => (chart.labels.length === 1 ? 117 : 77 + i * 44);
    const color = (v: number) => (bullet && v < ref ? colors.pink : colors.blue);
    return (
      <>
        <text className="strategy-value-label" style={{ color: colors.gold }} x={x(ref)} y="25" textAnchor="middle">
          {label(bullet ? chart.targetLabel : chart.referenceLabel)} · {ref}
          {suffix}
        </text>
        {chart.values.map((v, i) => (
          <g key={chart.labels[i]}>
            <text x="128" y={y(i) + 4} textAnchor="end">
              {label(chart.labels[i])}
            </text>
            {bullet ? (
              <>
                <rect x={x(0)} y={y(i) - 9} width={x(max) - x(0)} height="18" rx="4" fill="var(--plot-track)" />
                <rect
                  className="[--strategy-start-scale:0.01,1] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
                  x={x(0)}
                  y={y(i) - 5}
                  width={x(v) - x(0)}
                  height="10"
                  rx="3"
                  fill={color(v)}
                  style={{ transformOrigin: 'left center' }}
                />
              </>
            ) : (
              <>
                <line x1={x(min)} x2={x(max)} y1={y(i)} y2={y(i)} className="strategy-grid-line" />
                <path
                  className="[stroke-linecap:round] motion-safe:group-data-[presented=true]/strategy:animate-strategy-trace motion-safe:group-data-[presented=true]/strategy:[stroke-dasharray:1]"
                  pathLength="1"
                  d={`M${x(0)} ${y(i)}H${x(v)}`}
                  stroke={color(v)}
                  strokeWidth="2"
                />
                <circle className="[--strategy-start-scale:0.2] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark" cx={x(v)} cy={y(i)} r="4" fill={color(v)} />
              </>
            )}
            <text x={x(v)} y={y(i) - 14} textAnchor="middle" className="strategy-value-label" style={{ color: color(v) }}>
              {v}
              {suffix}
            </text>
          </g>
        ))}
        <path d={`M${x(ref)} 34V187`} stroke={colors.gold} strokeDasharray="3 4" opacity=".75" />
        {[min, (min + max) / 2, max].map((v) => (
          <text key={v} x={x(v)} y="212" textAnchor="middle">
            {v}
            {suffix}
          </text>
        ))}
        <Callouts
          notes={notes}
          point={(i, series) => [
            x(series ? ref : chart.values[i]),
            y(i),
            series ? colors.gold : color(chart.values[i]),
          ]}
        />
      </>
    );
  }

  const max = Math.max(...chart.gains);
  const x = (g: number) => 58 + (g / max) * 422,
    y = (g: number) => 171 - (g / max) * 130,
    extra = (g: number) => (chart.starts * g) / 100;
  const coords = chart.gains.map((g) => `${x(g)},${y(g)}`).join(' ');
  return (
    <>
      {[0, max / 2, max].map((g) => (
        <g key={g}>
          <path className="strategy-grid-line" d={`M52 ${y(g)}H492`} />
          <text x="44" y={y(g) + 4} textAnchor="end">
            {extra(g)}
          </text>
        </g>
      ))}
      <polygon points={`${x(0)},171 ${coords} ${x(max)},171`} fill={`url(#${gradient}-gain)`} opacity=".23" />
      <polyline
        className="[stroke-linecap:round] motion-safe:group-data-[presented=true]/strategy:animate-strategy-trace motion-safe:group-data-[presented=true]/strategy:[stroke-dasharray:1]"
        pathLength="1"
        points={coords}
        fill="none"
        color={colors.mint}
        stroke="currentColor"
        strokeWidth="2.5"
      />
      {chart.gains.map((g) => (
        <g key={g}>
          <circle cx={x(g)} cy={y(g)} r="3" fill={colors.mint} />
          {g > 0 && (
            <text
              x={x(g)}
              y={y(g) - 13}
              textAnchor="middle"
              className="strategy-value-label"
              style={{ color: colors.mint }}
            >
              +{extra(g)}
            </text>
          )}
          <text x={x(g)} y="193" textAnchor="middle">
            {signed(g)}
          </text>
        </g>
      ))}
      <text x="493" y="217" textAnchor="end">
        {label('rateLift')}
      </text>
      <Callouts notes={notes} point={(i) => [x(chart.gains[i]), y(chart.gains[i]), colors.mint]} />
    </>
  );
}
