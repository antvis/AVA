import { useId } from 'react';
import type { StrategyChart as Chart } from './analysisStrategyExamples';
import styles from './AnalysisStrategies.module.css';

const colors = { blue: '#65a9fb', pink: '#f17ab6', mint: '#48d4b2', gold: '#f9cc74' };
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

function ChartMarks({ chart, label, gradient }: { chart: Chart; label: (key: string) => string; gradient: string }) {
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
        {chart.band && (
          <g>
            <rect
              x={left}
              y={y(chart.band[1])}
              width={width}
              height={y(chart.band[0]) - y(chart.band[1])}
              fill="#65a9fb"
              opacity="0.14"
            />
            <path
              d={`M${left} ${y(chart.band[0])}H${right} M${left} ${y(chart.band[1])}H${right}`}
              stroke="#739ac8"
              strokeDasharray="4 4"
            />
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
          <g key={index} fill={colors[color]}>
            <polyline
              className={styles.trace}
              pathLength="1"
              style={{ animationDelay: `${index * 55}ms` }}
              points={values.map((value, i) => `${x(i)},${y(value)}`).join(' ')}
              fill="none"
              stroke={colors[color]}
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
                r={i === marker ? 5 : 2.8}
                stroke={i === marker ? '#142031' : undefined}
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
      </>
    );
  }

  if (chart.type === 'waterfall') {
    const slot = width / chart.labels.length;
    const y = (value: number) => bottom - (value / chart.max) * height;
    const totals = chart.values.reduce<number[]>((values, value) => [...values, (values.at(-1) ?? 0) + value], []);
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
          const color = start === 0 ? colors.blue : delta < 0 ? colors.pink : colors.gold;
          const value = start === 0 ? total : `${delta > 0 ? '+' : '−'}${Math.abs(delta)}`;
          return (
            <g key={key}>
              {!last && <path d={`M${x + 23} ${y(total)}h${slot - 46}`} stroke="#7990ae" strokeDasharray="3 3" />}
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
              <text x={x} y={y(Math.max(start, total)) - 8} textAnchor="middle" style={{ fill: color }}>
                {value}
              </text>
              <text x={x} y={213} textAnchor="middle">
                {label(key)}
              </text>
            </g>
          );
        })}
      </>
    );
  }

  if (chart.type === 'bars') {
    const chartLeft = 150;
    const chartRight = 455;
    const [min, max] = chart.domain;
    const x = (value: number) => chartLeft + ((value - min) / (max - min)) * (chartRight - chartLeft);
    const slot = height / chart.labels.length;
    return (
      <>
        <g className={styles.gridLines}>
          {[0, 1, 2, 3, 4].map((i) => {
            const tick = min + ((max - min) * i) / 4;
            return <path key={i} d={`M${x(tick)} ${top}V${bottom}`} />;
          })}
        </g>
        <path d={`M${x(0)} ${top}V${bottom}`} stroke="#52647d" />
        {chart.labels.map((key, index) => {
          const value = chart.values[index];
          const y = top + (index + 0.5) * slot;
          const color = index === chart.highlight ? colors.gold : value < 0 ? colors.pink : colors.blue;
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
                opacity={index === chart.highlight ? 1 : 0.7}
              />
              <text x={chartRight + 13} y={y + 4} style={{ fill: color }}>
                {value}
                {chart.suffix}
              </text>
            </g>
          );
        })}
      </>
    );
  }

  if (chart.type === 'funnel') {
    const center = 285;
    const span = (value: number) => (value / chart.values[0]) * 290;
    return chart.labels.map((key, index) => {
      const value = chart.values[index];
      const next = span(chart.values[index + 1]);
      const bar = span(value);
      const y = 19 + index * 49;
      const color = [colors.blue, colors.blue, colors.gold, colors.mint][index];
      return (
        <g key={key} className={styles.layer} style={{ animationDelay: `${index * 65}ms` }}>
          {index < chart.labels.length - 1 && (
            <path
              d={`M${center - bar / 2} ${y + 27}h${bar}L${center + next / 2} ${y + 49}h${-next}Z`}
              fill={color}
              opacity="0.16"
            />
          )}
          <rect x={center - bar / 2} y={y} width={bar} height="27" rx="4" fill={color} opacity="0.84" />
          <text x="123" y={y + 18} textAnchor="end">
            {label(key)}
          </text>
          <text x="459" y={y + 18} style={{ fill: color }}>
            {value.toLocaleString('en-US')}
          </text>
        </g>
      );
    });
  }

  if (chart.type === 'scatter') {
    const x = (value: number) => left + (value / 100) * width;
    const y = (value: number) => bottom - (value / 100) * height;
    return (
      <>
        <PointGrid />
        {chart.highlight !== undefined && (
          <g>
            <rect x={x(50)} y={y(50)} width={width / 2} height={height / 2} fill={colors.gold} opacity="0.1" />
            <path d={`M${x(50)} ${top}V${bottom} M${left} ${y(50)}H${right}`} stroke="#8192ac" strokeDasharray="4 4" />
          </g>
        )}
        {chart.points.map(([a, b], index) => (
          <circle
            key={index}
            className={styles.point}
            style={{ animationDelay: `${Math.round((a / 100) * 200)}ms` }}
            cx={x(a)}
            cy={y(b)}
            r={index === chart.highlight ? 7 : 3.8}
            fill={index === chart.highlight ? colors.gold : colors.blue}
            opacity={index === chart.highlight ? 1 : 0.72}
          />
        ))}
        {chart.guide && (
          <polyline
            className={styles.trace}
            pathLength="1"
            points={chart.guide.map(([a, b]) => `${x(a)},${y(b)}`).join(' ')}
            fill="none"
            stroke={colors.gold}
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
        )}
        <text x={left} y="12">
          {label(chart.y)}
        </text>
        <text x={right} y="213" textAnchor="end">
          {label(chart.x)}
        </text>
      </>
    );
  }

  return chart.rows.map((row, index) => (
    <g key={chart.labels[index]}>
      <text x="114" y={56 + index * 42} textAnchor="end">
        {label(chart.labels[index])}
      </text>
      {row.map((value, column) => (
        <g key={chart.labels[column]} className={styles.cell} style={{ animationDelay: `${(index + column) * 33}ms` }}>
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
            opacity={0.13 + Math.abs(value) * 0.44}
          />
          <text x={171 + column * 91} y={56 + index * 42} textAnchor="middle" style={{ fill: '#f3f7ff' }}>
            {value.toFixed(2)}
          </text>
        </g>
      ))}
    </g>
  ));
}

export default function StrategyChart({
  chart,
  label,
  title,
}: {
  chart: Chart;
  label: (key: string) => string;
  title: string;
}) {
  const gradient = useId();
  return (
    <svg viewBox="0 0 530 226" className={styles.plot} role="img" aria-label={title}>
      <defs>
        <linearGradient id={gradient} x2="0%" y2="100%">
          <stop stopColor={colors.blue} stopOpacity="0.28" />
          <stop offset="100%" stopColor={colors.blue} stopOpacity="0.025" />
        </linearGradient>
      </defs>
      <ChartMarks chart={chart} label={label} gradient={gradient} />
    </svg>
  );
}
