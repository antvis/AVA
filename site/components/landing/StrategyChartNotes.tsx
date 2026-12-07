import type { Mark } from './analysisStrategyExamples';
import styles from './AnalysisStrategies.module.css';

export type ChartNote = { mark: Mark; value: string; text: string };

function Glyph({ index }: { index: number }) {
  return index === 0 ? <circle r="3.4" /> : <path d="M0 -4.2 4.2 0 0 4.2 -4.2 0Z" />;
}

export function NoteValues({ notes }: { notes: ChartNote[] }) {
  return (
    <div className={styles.noteValues}>
      {notes.map(({ value, text }, i) => (
        <div key={i}>
          <strong>{value}</strong>
          <span>
            <svg viewBox="-7 -7 14 14" aria-hidden="true">
              <Glyph index={i} />
            </svg>
            {text}
          </span>
        </div>
      ))}
    </div>
  );
}

export function Callouts({
  notes,
  point,
}: {
  notes: ChartNote[];
  point: (index: number, series: number) => [number, number, string?];
}) {
  return (
    <g className={styles.callouts}>
      {notes.map(({ mark: [i, series = 0], text, value }, order) => {
        const [x, y, color = 'var(--plot-gold)'] = point(i, series);
        return (
          <g key={order} transform={`translate(${x} ${y})`} color={color}>
            <title>{`${text} · ${value}`}</title>
            <circle r="7.4" fill="var(--plot-field)" stroke="currentColor" strokeWidth="1.3" />
            <g className={styles.noteGlyph}>
              <Glyph index={order} />
            </g>
          </g>
        );
      })}
    </g>
  );
}
