import { useId } from 'react';
import { plotColors as colors, type StrategyChart as Chart } from './analysisStrategyExamples';
import { Callouts, type ChartNote } from './StrategyChartNotes';
import StrategyComparisonCharts from './StrategyComparisonCharts';

const left = 52;
const right = 507;
const top = 18;
const bottom = 191;
const width = right - left;
const height = bottom - top;

function PointGrid() {
  return (
    <g className="strategy-grid-line">
      {[0, 1, 2, 3, 4].map((line) => (
        <path key={line} d={`M${left} ${top + (line * height) / 4}H${right}`} />
      ))}
    </g>
  );
}

function ChartMarks({
  chart,
  label,
  gradient,
  notes,
}: {
  chart: Chart;
  label: (key: string) => string;
  gradient: string;
  notes: ChartNote[];
}) {
  if (chart.type === 'line') {
    const [min, max] = chart.domain;
    const x = (index: number) => left + 8 + (index * (width - 16)) / (chart.labels.length - 1);
    const y = (value: number) => bottom - ((value - min) / (max - min)) * height;
    const marker = chart.marker;
    const split = chart.split;
    return (
      <>
        <PointGrid />
        {[0, 1, 2, 3, 4].map((index) => {
          const tick = min + ((max - min) * index) / 4;
          return (
            <text key={index} x={left - 10} y={y(tick) + 4} textAnchor="end">
              {Number(tick.toFixed(1))}
            </text>
          );
        })}
        {chart.range && chart.series.length === 2 && (
          <polygon
            fill={colors.blue}
            opacity=".17"
            points={[
              ...chart.series[0].values.map((v, i) => [x(i), y(v)]).slice(chart.range[0], chart.range[1] + 1),
              ...chart.series[1].values
                .map((v, i) => [x(i), y(v)])
                .slice(chart.range[0], chart.range[1] + 1)
                .reverse(),
            ]
              .map(([a, b]) => a + ',' + b)
              .join(' ')}
          />
        )}
        {chart.range && chart.series.length === 1 && (
          <rect
            x={x(chart.range[0]) - 8}
            y={top}
            width={x(chart.range[1]) - x(chart.range[0]) + 16}
            height={height}
            fill={colors.violet}
            opacity="0.1"
          />
        )}
        {chart.band && (
          <g>
            <rect
              x={left}
              y={y(chart.band[1])}
              width={width}
              height={y(chart.band[0]) - y(chart.band[1])}
              fill={colors.blue}
              opacity="0.14"
            />
            <path
              d={`M${left} ${y(chart.band[0])}H${right} M${left} ${y(chart.band[1])}H${right}`}
              stroke={colors.blue}
              strokeOpacity=".55"
              strokeDasharray="4 4"
            />
            {chart.band.map((bound, index) => (
              <text className="strategy-reference-label" key={bound} x={left + 5} y={y(bound) - 5}>
                {label(index ? 'upperBound' : 'lowerBound')} {bound.toLocaleString('en-US')}
              </text>
            ))}
          </g>
        )}
        {chart.series.length === 1 && !chart.band && (
          <polygon
            points={`${x(0)},${bottom} ${chart.series[0].values.map((value, i) => `${x(i)},${y(value)}`).join(' ')} ${x(
              chart.labels.length - 1
            )},${bottom}`}
            fill={`url(#${gradient})`}
          />
        )}
        {split !== undefined &&
          [chart.series[0].values.slice(0, split), chart.series[0].values.slice(split)].map(
            (segment, i) => {
              const start = i ? split : 0;
              const mean = segment.reduce((sum, v) => sum + v, 0) / segment.length;
              return (
                <g key={start}>
                  <path
                    d={`M${x(start)} ${y(mean)}H${x(start + segment.length - 1)}`}
                    stroke={colors.gold}
                    strokeDasharray="3 4"
                  />
                  <text
                    className="strategy-reference-label"
                    x={(x(start) + x(start + segment.length - 1)) / 2}
                    y={y(mean) - 9}
                    textAnchor="middle"
                  >
                    {label('mean')} {Number(mean.toFixed(1))}
                  </text>
                </g>
              );
            }
          )}
        {marker !== undefined && (
          <path d={`M${x(marker)} ${top}V${bottom}`} stroke={colors.gold} opacity="0.75" strokeDasharray="4 5" />
        )}
        {chart.series.map(({ values, color = 'blue' }, index) => (
          <g key={index} fill={colors[color]} color={colors[color]}>
            <polyline
              className="[stroke-linecap:round] motion-safe:group-data-[presented=true]/strategy:animate-strategy-trace motion-safe:group-data-[presented=true]/strategy:[stroke-dasharray:1]"
              pathLength="1"
              style={{ animationDelay: `${index * 55}ms` }}
              points={values.map((value, i) => `${x(i)},${y(value)}`).join(' ')}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />
            {values.map((value, i) => (
              <circle
                key={i}
                className="[--strategy-start-scale:0.2] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
                style={{ animationDelay: `${60 + (i / (values.length - 1)) * 390}ms` }}
                cx={x(i)}
                cy={y(value)}
                fill={chart.band && (value < chart.band[0] || value > chart.band[1]) ? colors.pink : undefined}
                r={i === marker ? 5 : 2.8}
                stroke={i === marker ? 'var(--panel-base)' : undefined}
                strokeWidth="1.8"
              />
            ))}
          </g>
        ))}
        {chart.labels.map((key, index) => (
          <text
            key={key}
            x={x(index)}
            y={213}
            textAnchor={index === 0 ? 'start' : index === chart.labels.length - 1 ? 'end' : 'middle'}
          >
            {label(key)}
          </text>
        ))}
        <Callouts
          notes={notes}
          point={(i, series) => {
            const value = chart.series[series].values[i];
            const outside = chart.band && (value < chart.band[0] || value > chart.band[1]);
            return [x(i), y(value), outside ? colors.pink : colors[chart.series[series].color ?? 'blue']];
          }}
        />
      </>
    );
  }

  if (chart.type === 'waterfall') {
    const [min, max] = chart.domain;
    const y = (v: number) => bottom - ((v - min) / (max - min)) * height;
    let total = chart.opening ?? 0;
    const columns: { start: number; end: number; total: boolean }[] = [];
    if (chart.opening !== undefined) columns.push({ start: 0, end: total, total: true });
    for (const delta of chart.changes) {
      columns.push({ start: total, end: total + delta, total: false });
      total += delta;
    }
    columns.push({ start: 0, end: total, total: true });
    const slot = width / columns.length;
    const x = (i: number) => left + (i + 0.5) * slot;
    const half = Math.min(30, slot * 0.28);
    const color = (i: number) =>
      columns[i].total ? colors.blue : columns[i].end < columns[i].start ? colors.pink : colors.mint;
    return (
      <>
        {[0, 1, 2, 3, 4].map((i) => {
          const tick = min + ((max - min) * i) / 4;
          return (
            <g key={i}>
              <path className={tick === 0 ? 'strategy-zero-line' : 'strategy-grid-line'} d={`M${left} ${y(tick)}H${right}`} />
              <text x={left - 10} y={y(tick) + 4} textAnchor="end">
                {tick}
              </text>
            </g>
          );
        })}
        {columns.map(({ start, end, total: isTotal }, i) => {
          const v = end - start;
          return (
            <g key={chart.labels[i]}>
              {i < columns.length - 1 && (
                <path
                  d={`M${x(i) + half} ${y(end)}H${x(i + 1) - half}`}
                  stroke="var(--plot-rule)"
                  strokeDasharray="3 4"
                />
              )}
              <rect
                className="[--strategy-start-scale:1,0.01] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
                x={x(i) - half}
                y={y(Math.max(start, end))}
                width={2 * half}
                height={Math.abs(y(end) - y(start))}
                rx="2.5"
                fill={`url(#${gradient}-${isTotal ? 'total' : v < 0 ? 'loss' : 'gain'})`}
                style={{ transformOrigin: v < 0 ? 'center top' : 'center bottom', animationDelay: `${90 * i}ms` }}
              />
              <text
                className="strategy-value-label"
                style={{ color: color(i) }}
                textAnchor="middle"
                x={x(i)}
                y={y(Math.max(start, end)) - 8}
              >
                {v < 0 ? '−' : !isTotal && v > 0 ? '+' : ''}
                {Number(Math.abs(v).toFixed(2))}
              </text>
              <text textAnchor="middle" x={x(i)} y="215">
                {label(chart.labels[i])}
              </text>
            </g>
          );
        })}
        <Callouts notes={notes} point={(i) => [x(i), y((columns[i].start + columns[i].end) / 2), color(i)]} />
      </>
    );
  }

  if (chart.type === 'bars') {
    const chartLeft = 150;
    const chartRight = 455;
    const [min, max] = chart.domain;
    const x = (value: number) => chartLeft + ((value - min) / (max - min)) * (chartRight - chartLeft);
    const slot = height / chart.labels.length;
    const barColor = (i: number) =>
      chart.values[i] < 0 ? colors.pink : i === chart.highlight ? colors.gold : colors.blue;
    return (
      <>
        <g className="strategy-grid-line">
          {[0, 1, 2, 3, 4].map((i) => {
            const tick = min + ((max - min) * i) / 4;
            return <path key={i} d={`M${x(tick)} ${top}V${bottom}`} />;
          })}
        </g>
        <path d={`M${x(0)} ${top}V${bottom}`} stroke="var(--plot-rule)" />
        {chart.parent && (
          <g>
            <path
              d={`M8 ${top + slot / 2}v${slot * (chart.labels.length - 1)}`}
              stroke="var(--plot-rule)"
              fill="none"
            />
            {chart.labels.map((k, i) => (
              <path key={k} d={`M8 ${top + (i + 0.5) * slot}h8`} stroke="var(--plot-rule)" />
            ))}
            <text x="8" y="14">
              {label(chart.parent)} · {chart.values.reduce((sum, v) => sum + v, 0)}
            </text>
          </g>
        )}
        {chart.labels.map((key, index) => {
          const value = chart.values[index];
          const y = top + (index + 0.5) * slot;
          const color = barColor(index);
          return (
            <g key={key}>
              <text x={chartLeft - 12} y={y + 4} textAnchor="end">
                {label(key)}
              </text>
              <rect
                className="[--strategy-start-scale:0.01,1] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
                style={{
                  transformOrigin: value < 0 ? 'right center' : 'left center',
                  animationDelay: `${index * 50}ms`,
                }}
                x={Math.min(x(value), x(0))}
                y={y - 11}
                width={Math.abs(x(value) - x(0))}
                height={22}
                rx="3"
                fill={color}
                opacity={index === chart.highlight ? 1 : 0.84}
              />
              <text x={chartRight + 13} y={y + 4} className="strategy-value-label" style={{ color }}>
                {value}
                {chart.suffix}
              </text>
            </g>
          );
        })}
        <Callouts notes={notes} point={(i) => [x(chart.values[i]), top + (i + 0.5) * slot, barColor(i)]} />
      </>
    );
  }

  if (chart.type === 'funnel') {
    const center = 285;
    const stages = [colors.blue, colors.violet, colors.pink, colors.mint];
    const span = (value: number) => (value / chart.values[0]) * 290;
    return (
      <>
        {chart.labels.map((key, index) => {
          const value = chart.values[index];
          const next = span(chart.values[index + 1]);
          const bar = span(value);
          const y = 19 + index * 49;
          const color = stages[index];
          return (
            <g key={key} className="motion-safe:group-data-[presented=true]/strategy:animate-strategy-rise" style={{ animationDelay: `${index * 65}ms` }}>
              {index < chart.labels.length - 1 && (
                <path
                  d={`M${center - bar / 2} ${y + 27}h${bar}L${center + next / 2} ${y + 49}h${-next}Z`}
                  fill={color}
                  opacity="0.16"
                />
              )}
              {index < chart.values.length - 1 && (
                <text className="strategy-reference-label [--strategy-text-fill:var(--panel-ink)]" x={center} y={y + 43} textAnchor="middle">
                  ↓ {Number(((chart.values[index + 1] / value) * 100).toFixed(1))}%
                </text>
              )}
              <rect x={center - bar / 2} y={y} width={bar} height="27" rx="4" fill={color} opacity="0.84" />
              <text x="123" y={y + 18} textAnchor="end">
                {label(key)}
              </text>
              <text x="459" y={y + 18} className="strategy-value-label" style={{ color }}>
                {value.toLocaleString('en-US')}
              </text>
            </g>
          );
        })}
        <Callouts
          notes={notes}
          point={(i) => [center + ((i % 2 ? 1 : -1) * span(chart.values[i])) / 2, 32 + i * 49, stages[i]]}
        />
      </>
    );
  }

  if (chart.type === 'scatter') {
    const x = (value: number) => left + (value / chart.xMax) * width;
    const y = (value: number) => bottom - (value / 100) * height;
    return (
      <>
        <PointGrid />
        {chart.highlightFrom !== undefined && (
          <g>
            <rect
              x={x(chart.highlightFrom)}
              y={top}
              width={right - x(chart.highlightFrom)}
              height={height}
              fill={colors.mint}
              opacity=".08"
            />
            <path
              d={`M${x(chart.highlightFrom)} ${top}V${bottom}`}
              stroke={colors.mint}
              strokeDasharray="3 4"
              opacity=".7"
            />
            <text
              x={x(chart.highlightFrom) + 6}
              y={top + 15}
              className="strategy-value-label"
              style={{ color: colors.mint }}
            >
              ≥ {chart.highlightFrom}
              {chart.xSuffix}
            </text>
          </g>
        )}
        {chart.highlight !== undefined && (
          <g>
            <rect
              x={x(chart.xMax / 2)}
              y={y(50)}
              width={width / 2}
              height={height / 2}
              fill={colors.gold}
              opacity="0.1"
            />
            <path
              d={`M${x(chart.xMax / 2)} ${top}V${bottom} M${left} ${y(50)}H${right}`}
              stroke="var(--plot-rule)"
              strokeDasharray="4 4"
            />
          </g>
        )}
        {chart.points.map(([a, b], index) => (
          <circle
            key={index}
            className="[--strategy-start-scale:0.2] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
            style={{ animationDelay: `${Math.round((a / chart.xMax) * 200)}ms` }}
            cx={x(a)}
            cy={y(b)}
            r={index === chart.highlight ? 7 : 3.8}
            fill={index === chart.highlight ? colors.gold : colors.blue}
            opacity={index === chart.highlight ? 1 : 0.82}
          />
        ))}
        {chart.guide && (
          <polyline
            className="[stroke-linecap:round] motion-safe:group-data-[presented=true]/strategy:animate-strategy-trace motion-safe:group-data-[presented=true]/strategy:[stroke-dasharray:1]"
            pathLength="1"
            points={chart.guide.map(([a, b]) => `${x(a)},${y(b)}`).join(' ')}
            fill="none"
            color={colors.gold}
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
        )}
        {chart.guide?.map(([a, b]) => (
          <circle key={a} cx={x(a)} cy={y(b)} r="3" fill={colors.gold} />
        ))}
        {[0, 50, 100].map((tick) => (
          <g key={tick}>
            <text x={left - 8} y={y(tick) + 4} textAnchor="end">
              {tick}
            </text>
            <text x={x((tick / 100) * chart.xMax)} y={206} textAnchor="middle">
              {(tick / 100) * chart.xMax}
              {chart.xSuffix}
            </text>
          </g>
        ))}
        <text x={left} y="8">
          {label(chart.y)}
        </text>
        <text x={right} y="222" textAnchor="end">
          {label(chart.x)}
        </text>
        <Callouts
          notes={notes}
          point={(i, series) => {
            const [a, b] = (series && chart.guide ? chart.guide : chart.points)[i];
            return [x(a), y(b), series || i === chart.highlight ? colors.gold : colors.blue];
          }}
        />
      </>
    );
  }

  if (chart.type === 'dumbbell') {
    const x = (v: number) => 126 + v * 3.65;
    const y = (i: number) => 38 + i * 58;
    return (
      <>
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <path d={`M${x(v)} ${top}V${bottom}`} className="strategy-grid-line" />
            <text x={x(v)} y={211} textAnchor="middle">
              {v}%
            </text>
          </g>
        ))}
        {chart.labels.map((key, i) => (
          <g key={key}>
            <text x="108" y={y(i) + 5} textAnchor="end">
              {label(key)}
            </text>
            <path
              d={`M${x(chart.series[0][i])} ${y(i)}H${x(chart.series[1][i])}`}
              stroke="var(--plot-rule)"
              strokeWidth="3"
            />
            {chart.series.map((values, series) => (
              <g key={series}>
                <circle
                  className="[--strategy-start-scale:0.2] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
                  cx={x(values[i])}
                  cy={y(i)}
                  r="5"
                  fill={series ? colors.violet : colors.blue}
                />
                <text
                  x={x(values[i])}
                  y={y(i) + (series ? 20 : -10)}
                  textAnchor="middle"
                  className="strategy-value-label"
                  style={{ color: series ? colors.violet : colors.blue }}
                >
                  {values[i]}%
                </text>
              </g>
            ))}
          </g>
        ))}
        <Callouts
          notes={notes}
          point={(i, series) => [x(chart.series[series][i]), y(i), series ? colors.violet : colors.blue]}
        />
      </>
    );
  }

  if (chart.type === 'pareto' || chart.type === 'histogram') {
    const pareto = chart.type === 'pareto';
    const max = pareto ? 100 : Math.ceil(Math.max(...chart.values) / 10) * 10;
    const slot = width / chart.values.length;
    const x = (i: number) => left + (i + 0.5) * slot;
    const y = (value: number) => bottom - (value / max) * height;
    const cumulative = chart.values.reduce<number[]>((a, v) => [...a, (a.at(-1) ?? 0) + v], []);
    return (
      <>
        <PointGrid />
        {[0, 0.5, 1].map((f) => (
          <text key={f} x={left - 9} y={y(max * f) + 4} textAnchor="end">
            {max * f}%
          </text>
        ))}
        {chart.values.map((v, i) => (
          <g key={i}>
            <rect
              className="[--strategy-start-scale:1,0.01] motion-safe:group-data-[presented=true]/strategy:strategy-grow-mark"
              x={left + i * slot + (pareto ? 10 : 1)}
              y={y(v)}
              width={slot - (pareto ? 20 : 2)}
              height={bottom - y(v)}
              fill={colors.blue}
              style={{ transformOrigin: 'bottom', animationDelay: `${i * 40}ms` }}
            />
            <text x={x(i)} y={214} textAnchor="middle">
              {chart.labels[i]}
            </text>
          </g>
        ))}
        {pareto && (
          <>
            <path d={`M${left} ${y(chart.threshold)}H${right}`} stroke={colors.gold} strokeDasharray="4 4" />
            <polyline
              className="[stroke-linecap:round] motion-safe:group-data-[presented=true]/strategy:animate-strategy-trace motion-safe:group-data-[presented=true]/strategy:[stroke-dasharray:1]"
              pathLength="1"
              points={cumulative.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
              color={colors.gold}
              stroke="currentColor"
              strokeWidth="2.6"
              fill="none"
            />
          </>
        )}
        <Callouts notes={notes} point={(i) => [x(i), y(pareto ? cumulative[i] : chart.values[i])]} />
      </>
    );
  }

  if (chart.type === 'heatmap') {
    const cellWidth = Math.min(152, 362 / chart.labels.length),
      cellHeight = Math.min(61, 160 / chart.rows.length);
    const x = (i: number) => 139 + (i + 0.5) * cellWidth;
    const y = (i: number) => 43 + (i + 0.5) * cellHeight;
    const max = Math.max(...chart.rows.flat().map((v) => Math.abs(v ?? 0)));
    const tone = (v: number | null) => (v === null ? 'var(--plot-rule)' : v < 0 ? colors.pink : colors.blue);
    return (
      <>
        {chart.labels.map((key, i) => (
          <text key={key} x={x(i)} y="28" textAnchor="middle">
            {label(key)}
          </text>
        ))}
        {chart.rows.map((row, i) => (
          <g key={chart.rowLabels[i]}>
            <text x="126" y={y(i) + 4} textAnchor="end">
              {label(chart.rowLabels[i])}
            </text>
            {row.map((v, j) => (
              <g key={j} className="[--strategy-text-fill:var(--panel-ink)] motion-safe:group-data-[presented=true]/strategy:animate-strategy-cell" style={{ animationDelay: `${(i + j) * 50}ms` }}>
                <rect
                  x={x(j) - cellWidth / 2 + 2}
                  y={y(i) - cellHeight / 2 + 2}
                  width={cellWidth - 4}
                  height={cellHeight - 4}
                  rx="4"
                  fill={tone(v)}
                  fillOpacity={v === null ? 0.05 : 0.1 + (0.36 * Math.abs(v)) / max}
                />
                <text x={x(j)} y={y(i) + 5} textAnchor="middle">
                  {v === null ? '—' : `${v}${chart.suffix ?? ''}`}
                </text>
              </g>
            ))}
          </g>
        ))}
        <Callouts
          notes={notes}
          point={(j, i) => [x(j) - cellWidth / 2 + 15, y(i) - cellHeight / 2 + 14, tone(chart.rows[i][j])]}
        />
      </>
    );
  }

  if (chart.type !== 'matrix')
    return <StrategyComparisonCharts chart={chart} notes={notes} label={label} gradient={gradient} />;
  return (
    <>
      {chart.rows.map((row, index) => (
        <g key={chart.labels[index]}>
          <text x="114" y={56 + index * 42} textAnchor="end">
            {label(chart.labels[index])}
          </text>
          {row.map((value, column) => (
            <g
              key={chart.labels[column]}
              className="[--strategy-text-fill:var(--panel-ink)] motion-safe:group-data-[presented=true]/strategy:animate-strategy-cell"
              style={{ animationDelay: `${(index + column) * 33}ms` }}
            >
              {index === 0 && (
                <text x={171 + column * 91} y="19" textAnchor="middle">
                  {label(chart.labels[column])}
                </text>
              )}
              <rect
                x={129 + column * 91}
                y={33 + index * 42}
                width="84"
                height="37"
                rx="4"
                fill={value < 0 ? colors.pink : colors.blue}
                opacity={0.09 + Math.abs(value) * 0.31}
              />
              <text x={171 + column * 91} y={56 + index * 42} textAnchor="middle">
                {value.toFixed(2)}
              </text>
            </g>
          ))}
        </g>
      ))}
      <Callouts notes={notes} point={(col, row) => [141 + col * 91, 42 + row * 42]} />
    </>
  );
}

export default function StrategyChart({
  chart,
  label,
  title,
  notes,
}: {
  chart: Chart;
  label: (key: string) => string;
  title: string;
  notes: ChartNote[];
}) {
  const gradient = useId();
  return (
    <svg
      viewBox="0 -62 530 291"
      data-chart-type={chart.type}
      className="block h-auto w-full overflow-visible [&_text]:tabular-nums [&_text]:[font-family:var(--font-body)] [&_text]:[fill:var(--strategy-text-fill,var(--panel-muted))]
        [&_text]:[font-size:var(--strategy-text-size,13px)] max-[481px]:[&_text]:[font-size:var(--strategy-text-size,15px)]"
      role="img"
      aria-label={[title, ...notes.map((note) => `${note.text} · ${note.value}`)].join(' · ')}
    >
      <defs>
        <linearGradient id={gradient} x2="0%" y2="100%">
          <stop
            stopColor={chart.type === 'line' ? colors[chart.series[0].color ?? 'blue'] : colors.blue}
            stopOpacity=".25"
          />
          <stop offset="100%" stopColor="var(--plot-field)" stopOpacity="0" />
        </linearGradient>
        {(['gain', 'loss', 'total'] as const).map((tone) => {
          const color = { gain: colors.mint, loss: colors.pink, total: colors.blue }[tone];
          return (
            <linearGradient
              key={tone}
              id={`${gradient}-${tone}`}
              x1="0%"
              y1={tone === 'loss' ? '0%' : '100%'}
              x2="0%"
              y2={tone === 'loss' ? '100%' : '0%'}
            >
              <stop stopColor={color} stopOpacity=".35" />
              <stop offset="100%" stopColor={color} stopOpacity=".98" />
            </linearGradient>
          );
        })}
      </defs>

      <ChartMarks chart={chart} label={label} gradient={gradient} notes={notes} />
    </svg>
  );
}
