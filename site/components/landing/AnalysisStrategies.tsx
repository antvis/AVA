'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { SectionLink } from './Section';
import { strategies } from './analysisStrategyExamples';
import StrategyChart from './StrategyChart';
import styles from './AnalysisStrategies.module.css';

export default function AnalysisStrategies() {
  const t = useTranslations('AnalysisStrategies');
  const stageRef = useRef<HTMLDivElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState({ strategy: 0, step: 0 });
  const [autoplay, setAutoplay] = useState(true);
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);
  const strategy = strategies[position.strategy];
  const step = strategy.steps[position.step];
  const strategyKey = `strategies.${strategy.id}`;
  const stepKey = `${strategyKey}.steps.${step.id}`;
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
        inView = entry.isIntersecting && entry.intersectionRatio >= 0.45;
        updateVisibility();
      },
      { threshold: 0.45 }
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
      if (current.step + 1 < strategies[current.strategy].steps.length) {
        return { ...current, step: current.step + 1 };
      }
      return { strategy: (current.strategy + 1) % strategies.length, step: 0 };
    });
  }

  function select(strategyIndex: number, stepIndex: number) {
    setAutoplay(false);
    setPosition({ strategy: strategyIndex, step: stepIndex });
  }

  return (
    <section
      id="analysis-strategies"
      aria-labelledby="analysis-strategies-title"
      className={styles.section}
      onFocusCapture={(event) => {
        if (!playRef.current?.contains(event.target)) setAutoplay(false);
      }}
    >
      <div className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>AVA Agent Skill</p>
          <h2 id="analysis-strategies-title">{t('title')}</h2>
        </div>
        <div className={styles.intro}>
          <p>{t('description')}</p>
          <SectionLink href="/documentation/analysis/methods/#choose-a-strategy">{t('exploreMethods')}</SectionLink>
        </div>
      </div>

      <div className={styles.showcase}>
        <div className={styles.toolbar}>
          <div className={styles.strategies} role="group" aria-label={t('chooseStrategy')}>
            {strategies.map(({ id }, index) => (
              <button
                key={id}
                type="button"
                aria-pressed={index === position.strategy}
                aria-controls="analysis-strategy-stage"
                onClick={() => select(index, 0)}
              >
                {t(`strategies.${id}.name`)}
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
              <p>{t('exampleQuestion')}</p>
              <h3>{t(`${strategyKey}.question`)}</h3>
            </div>
            <ol className={styles.pipeline} aria-label={t('methodPipeline')}>
              {strategy.steps.map(({ id }, index) => (
                <li key={id}>
                  <button
                    type="button"
                    data-state={index === position.step ? 'current' : index < position.step ? 'complete' : 'upcoming'}
                    aria-pressed={index === position.step}
                    aria-controls="analysis-strategy-evidence"
                    onClick={() => select(position.strategy, index)}
                  >
                    <span className={styles.stepNumber} aria-hidden="true">
                      {index + 1}
                    </span>
                    <span className={styles.stepCopy}>
                      <strong>{t(`${strategyKey}.steps.${id}.name`)}</strong>
                      <small>{t(`${strategyKey}.steps.${id}.action`)}</small>
                    </span>
                    {index === position.step && (
                      <span className={styles.progressTrack} aria-hidden="true">
                        <span
                          key={`${strategy.id}-${step.id}`}
                          className={styles.progress}
                          data-running={running}
                          onAnimationEnd={advance}
                        />
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ol>
          </div>

          <figure id="analysis-strategy-evidence" className={styles.evidence} key={`${strategy.id}-${step.id}`}>
            <div className={styles.evidenceBody}>
              <div className={styles.chartHeader}>
                <div>
                  <p>{t('exampleData')}</p>
                  <strong>{t(`${stepKey}.chartTitle`)}</strong>
                </div>
                <span>{t(`${stepKey}.metric`)}</span>
              </div>
              <div className={styles.legend}>
                {step.chart.type === 'line' &&
                  step.chart.series.map(
                    ({ label, color }) =>
                      label && (
                        <span key={label} data-color={color}>
                          {t(`chartLabels.${label}`)}
                        </span>
                      )
                  )}
              </div>
              <StrategyChart
                chart={step.chart}
                label={(key) => t(`chartLabels.${key}`)}
                title={t(`${stepKey}.chartTitle`)}
              />
            </div>
            <figcaption className={styles.finding}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="m8 2 1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5L8 2Z"
                  stroke="currentColor"
                  strokeWidth="1.15"
                  strokeLinejoin="round"
                />
              </svg>
              <span>{t(`${stepKey}.finding`)}</span>
            </figcaption>
          </figure>
          <span className={styles.srOnly} aria-live={autoplay ? 'off' : 'polite'} aria-atomic="true">
            {t(`${stepKey}.name`)} · {t(`${stepKey}.finding`)}
          </span>
        </div>
      </div>
    </section>
  );
}
