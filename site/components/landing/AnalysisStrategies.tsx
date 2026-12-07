'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { SectionLink } from './Section';
import type { SkillStrategy } from '../../lib/analysis-skill';
import { methodCharts } from './analysisStrategyExamples';
import StrategyChart from './StrategyChart';
import styles from './AnalysisStrategies.module.css';

const strategyIcons: Record<string, string> = {
  'change-attribution': 'M3 5h4v6H3z M10 8h4v4h-4z M17 11h4v7h-4z M7 8h3m4 3h3',
  'insight-discovery': 'm3 16 5-6 4 3 8-8 M15 5h5v5',
  'anomaly-diagnosis': 'M2 12h5l3-7 4 14 3-7h5',
  'opportunity-discovery': 'M4 4h16l-6 7v6l-4 3v-9z',
  'segment-discovery': 'M14 12a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0Zm7 0a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0Z',
  'driver-analysis': 'M4 7h6m4 0h6M4 17h10m4 0h2 M10 4v6m6 4v6',
};

export default function AnalysisStrategies({ strategies }: { strategies: SkillStrategy[] }) {
  const t = useTranslations('AnalysisStrategies');
  const stageRef = useRef<HTMLDivElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState({ strategy: 0, step: 0 });
  const [autoplay, setAutoplay] = useState(true);
  const [visible, setVisible] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);
  const [hovered, setHovered] = useState(false);
  const strategy = strategies[position.strategy];
  const methods = strategy.stages.flatMap((phase) => phase.methods);
  const method = methods[position.step];
  const illustration = methodCharts[method.id];
  const methodKey = `methods.${method.id}`;
  const strategyKey = `strategies.${strategy.id}`;
  const running = autoplay && visible && !hovered;

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stopForReducedMotion = () => {
      if (motion.matches) setAutoplay(false);
    };
    stopForReducedMotion();
    motion.addEventListener('change', stopForReducedMotion);

    let inView = false;
    const updateVisibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(
      ([entry]) => {
        inView = entry.isIntersecting && entry.intersectionRatio >= 0.25;
        if (inView) setHasEntered(true);
        updateVisibility();
      },
      { threshold: 0.25 }
    );
    observer.observe(stage);
    document.addEventListener('visibilitychange', updateVisibility);

    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', updateVisibility);
      motion.removeEventListener('change', stopForReducedMotion);
    };
  }, []);

  function advance() {
    setPosition((current) => {
      if (
        current.step + 1 <
        strategies[current.strategy].stages.reduce((count, phase) => count + phase.methods.length, 0)
      ) {
        return { ...current, step: current.step + 1 };
      }
      return { strategy: (current.strategy + 1) % strategies.length, step: 0 };
    });
  }

  function select(next: { step: number; strategy?: number }) {
    setAutoplay(false);
    setPosition((current) => ({ ...current, ...next }));
  }

  return (
    <section
      id="analysis-strategies"
      aria-labelledby="analysis-strategies-title"
      className={styles.section}
      data-presented={hasEntered}
      onFocusCapture={(event) => {
        if (!playRef.current?.contains(event.target)) setAutoplay(false);
      }}
    >
      <div className={styles.heading}>
        <div>
          <h2 id="analysis-strategies-title">{t('title')}</h2>
        </div>
        <div className={styles.intro}>
          <p>{t('description')}</p>
          <SectionLink href="/documentation/analysis/methods/#choose-a-strategy">{t('exploreMethods')}</SectionLink>
        </div>
      </div>

      <div className={styles.showcase}>
        <div className={styles.toolbar}>
          <div
            className={styles.strategies}
            role="group"
            aria-label={t('chooseStrategy')}
            style={
              {
                '--active-column': position.strategy,
                '--compact-column': position.strategy % 3,
                '--compact-row': Math.floor(position.strategy / 3),
              } as CSSProperties
            }
          >
            {strategies.map(({ id, name }, index) => (
              <button
                key={id}
                type="button"
                aria-pressed={index === position.strategy}
                aria-controls="analysis-strategy-stage"
                onClick={() => select({ strategy: index, step: 0 })}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="17"
                  height="17"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d={strategyIcons[id]} />
                </svg>
                <span>{name}</span>
              </button>
            ))}
          </div>
          <button
            ref={playRef}
            type="button"
            className={styles.playback}
            aria-label={t(autoplay ? 'pause' : 'play')}
            title={t(autoplay ? 'pause' : 'play')}
            onClick={() => setAutoplay((playing) => !playing)}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              {autoplay ? (
                <path d="M6 3.5v9m4-9v9" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              ) : (
                <path d="M6 3.8v8.4l6.1-4.2Z" fill="currentColor" stroke="currentColor" strokeLinejoin="round" />
              )}
            </svg>
          </button>
        </div>

        <div
          className={styles.stage}
          id="analysis-strategy-stage"
          ref={stageRef}
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse') setHovered(true);
          }}
          onPointerLeave={() => setHovered(false)}
        >
          <div className={styles.workflow}>
            <div className={styles.question} key={strategy.id}>
              <p>
                {t('scope', { phases: strategy.stages.length, methods: new Set(methods.map(({ id }) => id)).size })}
              </p>
              <h3>{t.has(`${strategyKey}.question`) ? t(`${strategyKey}.question`) : strategy.name}</h3>
            </div>
            <ol className={styles.pipeline} aria-label={t('methodPipeline')}>
              {strategy.stages.map((phase) => {
                const active = phase.methods.includes(method);
                const key = `stages.${phase.key}`;
                return (
                  <li key={phase.key} data-active={active}>
                    <strong>{t.has(`${key}.title`) ? t(`${key}.title`) : phase.heading}</strong>
                    {phase.methods.length > 0 && (
                      <div className={styles.choices}>
                        {phase.methods.map((option) => (
                          <button
                            type="button"
                            key={option.id}
                            aria-pressed={option === method}
                            aria-controls="analysis-strategy-evidence"
                            onClick={() => select({ step: methods.indexOf(option) })}
                          >
                            {option.name}
                          </button>
                        ))}
                      </div>
                    )}
                    {(active || !phase.methods.length) && t.has(`${key}.guidance`) && <p>{t(`${key}.guidance`)}</p>}
                  </li>
                );
              })}
            </ol>
          </div>

          <figure id="analysis-strategy-evidence" className={styles.evidence}>
            {illustration ? (
              <>
                <div key={method.id}>
                  <div className={styles.chartHeader}>
                    <span>{method.name}</span>
                    <h4>{t(`${methodKey}.question`)}</h4>
                  </div>
                  <div className={styles.chartMeta}>
                    <span>{t(`${methodKey}.chartTitle`)}</span>
                    <div className={styles.legend}>
                      {illustration.chart.type === 'line' &&
                        illustration.chart.series.map(
                          ({ label, color }) =>
                            label && (
                              <span key={label} data-color={color}>
                                {t(`chartLabels.${label}`)}
                              </span>
                            )
                        )}
                      {illustration.chart.type === 'dumbbell' && (
                        <>
                          <span>{t('chartLabels.planA')}</span>
                          <span data-color="pink">{t('chartLabels.planB')}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <StrategyChart
                    chart={illustration.chart}
                    label={(key) => t(`chartLabels.${key}`)}
                    title={t(`${methodKey}.chartTitle`)}
                    notes={illustration.marks.map((mark, i) => ({ mark, text: t(`${methodKey}.note${i + 1}`) }))}
                  />
                </div>
                <figcaption className={styles.finding}>
                  <span key={method.id}>{t(`${methodKey}.finding`)}</span>
                </figcaption>
              </>
            ) : (
              <figcaption>
                <a href={method.href}>{method.name} ↗</a>
              </figcaption>
            )}
            <span className={styles.progressTrack} aria-hidden="true">
              <span
                key={`${strategy.id}-${position.step}`}
                className={styles.progress}
                data-running={running}
                onAnimationEnd={advance}
              />
            </span>
          </figure>
          <span className={styles.srOnly} aria-live={autoplay ? 'off' : 'polite'} aria-atomic="true">
            {method.name}
            {illustration && ` · ${t(`${methodKey}.finding`)}`}
          </span>
        </div>
      </div>
    </section>
  );
}
