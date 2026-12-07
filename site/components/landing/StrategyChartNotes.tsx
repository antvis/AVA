import type { Mark } from './analysisStrategyExamples';

export type ChartNote = { mark: Mark; value: string; text: string };

export function Callouts({
  notes,
  point,
}: {
  notes: ChartNote[];
  point: (index: number, series: number) => [number, number, string?];
}) {
  // Reserve a gutter above the plot for labels so they don't cover the data.
  const anchors = notes
    .map(({ mark: [index, series = 0], text, value }) => ({ xy: point(index, series), text, value }))
    .sort((a, b) => a.xy[0] - b.xy[0]);

  return (
    <g className="pointer-events-none font-[600] [--strategy-text-fill:currentColor] [--strategy-text-size:14px] max-[481px]:[--strategy-text-size:17px] motion-safe:group-data-[presented=true]/strategy:animate-strategy-callout">
      {anchors.map(({ xy: [x, y, color = 'var(--plot-gold)'], text, value }, index) => {
        const left = index === 0;
        const start = left ? 16 : 514;
        const elbow = x + (left ? -8 : 8);
        const stem = Math.max(start - 95, Math.min(start + 95, elbow));
        const rail = left ? -12 : -8;
        return (
          <g key={index} style={{ color }}>
            <path
              d={`M${stem} -16V${rail}H${elbow}L${x} ${y}`}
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
            <text x={start} y="-41" textAnchor={left ? 'start' : 'end'}>
              {text}
              <tspan x={start} y="-21">
                {value}
              </tspan>
            </text>
          </g>
        );
      })}
    </g>
  );
}
