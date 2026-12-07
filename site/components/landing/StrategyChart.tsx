import { useId } from 'react';
import { plotColors as colors, type StrategyChart as Chart, type Mark } from './analysisStrategyExamples';
import styles from './AnalysisStrategies.module.css';

const left = 52;
const right = 507;
const top = 18;
const bottom = 191;
const width = right - left;
const height = bottom - top;

function PointGrid() {
  return (
    <g className={styles.gridLines}>
      {[0, 1, 2, 3, 4].map((line) => (
        <path key={line} d={`M${left} ${top + (line * height) / 4}H${right}`} />
      ))}
      {[0, 1, 2, 3, 4, 5, 6].map((line) => (
        <path key={line} d={`M${left + (line * width) / 6} ${top}V${bottom}`} />
      ))}
    </g>
  );
}

export type ChartNote = { mark: Mark; text: string };

function Callouts({
  notes,
  point,
}: {
  notes: ChartNote[];
  point: (index: number, series: number) => [number, number, string?];
}) {
  // Keep text in a dedicated gutter so labels never cover the data they explain.
  const anchors = notes
    .map(({ mark: [index, series = 0], text }) => ({ xy: point(index, series), text }))
    .sort((a, b) => a.xy[0] - b.xy[0]);
  return (
    <g className={styles.callouts}>
      {anchors.map(({ xy: [x, y, color = colors.gold], text }, index) => {
        const start = index === 0 ? 16 : 514;
        const elbow = x + (index === 0 ? -8 : 8);
        const stem = Math.max(start - 95, Math.min(start + 95, elbow));
        const rail = index === 0 ? -14 : -10;
        return (
          <g key={text} style={{ color }}>
            <path
              d={`M${stem} -18 V${rail} H${elbow} L${x} ${y}`}
              fill="none"
              stroke="currentColor"
              strokeOpacity=".62"
              strokeWidth="1"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <circle
              cx={x}
              cy={y}
              r="7"
              fill="currentColor"
              fillOpacity=".12"
              stroke="currentColor"
              strokeOpacity=".56"
            />
            <circle cx={x} cy={y} r="3.4" fill="currentColor" stroke="var(--panel-base)" strokeWidth="1.4" />
            <text x={start} y="-22" textAnchor={index === 0 ? 'start' : 'end'}>
              {text}
            </text>
          </g>
        );
      })}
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
              <text className={styles.referenceLabel} key={bound} x={left + 5} y={y(bound) - 5}>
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
        {marker !== undefined && (
          <path d={`M${x(marker)} ${top}V${bottom}`} stroke={colors.gold} opacity="0.75" strokeDasharray="4 5" />
        )}
        {chart.series.map(({ values, color = 'blue' }, index) => (
          <g key={index} fill={colors[color]} color={colors[color]}>
            <polyline
              className={styles.trace}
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
                className={styles.point}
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
    const slot = width / chart.labels.length;
    const y = (value: number) => bottom - (value / chart.max) * height;
    const totals = chart.values.reduce<number[]>((values, value) => [...values, (values.at(-1) ?? 0) + value], []);
    const deltaColor = (v: number) => (v < 0 ? colors.pink : colors.mint);
    return (
      <>
        <PointGrid />
        {[0, 1, 2, 3, 4].map((index) => {
          const tick = (chart.max * index) / 4;
          return (
            <text key={index} x={left - 10} y={y(tick) + 4} textAnchor="end">
              {tick}
            </text>
          );
        })}
        {chart.labels.map((key, index) => {
          const last = index === totals.length;
          const total = totals[last ? index - 1 : index];
          const delta = chart.values[index];
          const start = index === 0 || last ? 0 : totals[index - 1];
          const x = left + (index + 0.5) * slot;
          const color = start === 0 ? colors.blue : deltaColor(delta);
          const value = start === 0 ? total : `${delta > 0 ? '+' : '−'}${Math.abs(delta)}`;
          return (
            <g key={key}>
              {!last && (
                <path d={`M${x + 23} ${y(total)}h${slot - 46}`} stroke="var(--plot-rule)" strokeDasharray="3 3" />
              )}
              <rect
                className={styles.column}
                style={{
                  transformOrigin: delta < 0 ? 'center top' : 'center bottom',
                  animationDelay: `${index * 55}ms`,
                }}
                x={x - 23}
                y={y(Math.max(start, total))}
                width={46}
                height={Math.abs(y(start) - y(total))}
                rx="1.5"
                fill={color}
              />
              <text
                x={x}
                y={y(Math.max(start, total)) - 8}
                textAnchor="middle"
                className={styles.valueLabel}
                style={{ color }}
              >
                {value}
              </text>
              <text x={x} y={213} textAnchor="middle">
                {label(key)}
              </text>
            </g>
          );
        })}
        <Callouts
          notes={notes}
          point={(i) => [left + (i + 0.5) * slot, y((totals[i - 1] + totals[i]) / 2), deltaColor(chart.values[i])]}
        />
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
        <g className={styles.gridLines}>
          {[0, 1, 2, 3, 4].map((i) => {
            const tick = min + ((max - min) * i) / 4;
            return <path key={i} d={`M${x(tick)} ${top}V${bottom}`} />;
          })}
        </g>
        <path d={`M${x(0)} ${top}V${bottom}`} stroke="var(--plot-rule)" />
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
                className={styles.bar}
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
              <text x={chartRight + 13} y={y + 4} className={styles.valueLabel} style={{ color }}>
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
            <g key={key} className={styles.layer} style={{ animationDelay: `${index * 65}ms` }}>
              {index < chart.labels.length - 1 && (
                <path
                  d={`M${center - bar / 2} ${y + 27}h${bar}L${center + next / 2} ${y + 49}h${-next}Z`}
                  fill={color}
                  opacity="0.16"
                />
              )}
              {index < chart.values.length - 1 && (
                <text className={styles.conversionLabel} x={center} y={y + 43} textAnchor="middle">
                  ↓ {Number(((chart.values[index + 1] / value) * 100).toFixed(1))}%
                </text>
              )}
              <rect x={center - bar / 2} y={y} width={bar} height="27" rx="4" fill={color} opacity="0.84" />
              <text x="123" y={y + 18} textAnchor="end">
                {label(key)}
              </text>
              <text x="459" y={y + 18} className={styles.valueLabel} style={{ color }}>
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
              className={styles.valueLabel}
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
            className={styles.point}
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
            className={styles.trace}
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
            <path d={`M${x(v)} ${top}V${bottom}`} className={styles.gridLines} />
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
                  className={styles.point}
                  cx={x(values[i])}
                  cy={y(i)}
                  r="5"
                  fill={series ? colors.violet : colors.blue}
                />
                <text
                  x={x(values[i])}
                  y={y(i) + (series ? 20 : -10)}
                  textAnchor="middle"
                  className={styles.valueLabel}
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
              className={styles.column}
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
              className={styles.trace}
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
    const x = (i: number) => 180 + 115 * i;
    const y = (i: number) => 68 + 70 * i;
    const max = Math.max(...chart.rows.flat().map(Math.abs));
    return (
      <>
        {chart.labels.map((k, i) => (
          <text key={k} x={x(i)} y="24" textAnchor="middle">
            {label(k)}
          </text>
        ))}
        {chart.rows.map((row, i) => (
          <g key={i}>
            <text x="111" y={y(i) + 5} textAnchor="end">
              {label(chart.rowLabels[i])}
            </text>
            {row.map((v, j) => (
              <g className={styles.cell} key={j}>
                <rect
                  x={x(j) - 54}
                  y={y(i) - 28}
                  width="108"
                  height="56"
                  rx="4"
                  fill={v < 0 ? colors.pink : colors.blue}
                  opacity={0.09 + (0.3 * Math.abs(v)) / max}
                />
                <text x={x(j)} y={y(i) + 5} textAnchor="middle">
                  {v}
                </text>
              </g>
            ))}
          </g>
        ))}
        <Callouts notes={notes} point={(column, row) => [x(column) - 38, y(row) - 12]} />
      </>
    );
  }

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
              className={styles.cell}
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
      viewBox="0 -47 530 273"
      className={styles.plot}
      role="img"
      aria-label={[title, ...notes.map((note) => note.text)].join(' · ')}
    >
      <defs>
        <linearGradient id={gradient} x2="0%" y2="100%">
          <stop
            stopColor={chart.type === 'line' ? colors[chart.series[0].color ?? 'blue'] : colors.blue}
            stopOpacity=".25"
          />
          <stop offset="100%" stopColor="var(--plot-field)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="0" y="-8" width="530" height="234" rx="6" fill="var(--plot-field)" />
      <ChartMarks chart={chart} label={label} gradient={gradient} notes={notes} />
    </svg>
  );
}
