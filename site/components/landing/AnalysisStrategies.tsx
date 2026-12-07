'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { SectionHeading, SectionLink } from './Section';
import type { SkillStrategy } from '../../lib/analysis-skill';
import { methodCharts, plotColors } from './analysisStrategyExamples';
import StrategyChart from './StrategyChart';
import StrategyScoreboard from './StrategyScoreboard';
import styles from './AnalysisStrategies.module.css';

const strategyIcons: Partial<Record<string, string>> = {
  'change-attribution':
    'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*-PCUSp9ulvcAAAAAFiAAAAgAegfkAQ/original',
  'insight-discovery':
    'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*j24dRJGwV_QAAAAAFSAAAAgAegfkAQ/original',
  'anomaly-diagnosis':
    'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*A2uETLdKddoAAAAAGOAAAAgAegfkAQ/original',
  'opportunity-discovery':
    'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*YW5wRJDmFwYAAAAAFhAAAAgAegfkAQ/original',
  'segment-discovery':
    'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*zNOWTqCvA6YAAAAAHJAAAAgAegfkAQ/original',
  'driver-analysis':
    'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*N4KuSYLii8wAAAAAF7AAAAgAegfkAQ/original',
};

const reducedMotionQuery = '(prefers-reduced-motion: reduce)';

type Position = { strategy: number; step: number; seen: number[] };
type PlayState = 'complete' | 'current' | 'waiting';

function visitMethod(current: Position, step: number): Position {
  if (step === current.step) return current;
  const seen = current.seen.includes(current.step) ? current.seen : [...current.seen, current.step];
  return { ...current, step, seen };
}

function StageMarker({ state, running, advance }: { state: PlayState; running: boolean; advance: () => void }) {
  return (
    <svg className={styles.stageMarker} viewBox="0 0 20 20" aria-hidden="true">
      {state === 'current' ? (
        <>
          <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeOpacity=".23" strokeWidth="1.8" />
          <circle
            className={styles.progress}
            data-running={running}
            onAnimationEnd={advance}
            cx="10"
            cy="10"
            r="7.5"
            pathLength="1"
            transform="rotate(-90 10 10)"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="10" cy="10" r="3.2" fill="currentColor" />
        </>
      ) : state === 'complete' ? (
        <>
          <circle cx="10" cy="10" r="6.4" fill="currentColor" />
          <path
            d="m7.2 10 1.9 2 3.8-4.1"
            fill="none"
            stroke="#fff"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <circle cx="10" cy="10" r="3.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
      )}
    </svg>
  );
}

export default function AnalysisStrategies({ strategies }: { strategies: SkillStrategy[] }) {
  const t = useTranslations('AnalysisStrategies');
  const stageRef = useRef<HTMLDivElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<Position>({ strategy: 0, step: 0, seen: [] });
  const [replay, setReplay] = useState(0);
  const [autoplay, setAutoplay] = useState(true);
  const [visible, setVisible] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);
  const [workflowExpanded, setWorkflowExpanded] = useState(false);
  const strategy = strategies[position.strategy];
  const methods = strategy.stages.flatMap((phase) => phase.methods);
  const method = methods[position.step];
  const strategyRun = `${strategy.id}-${replay}`;
  const slide = `${strategyRun}-${position.step}`;
  const currentPhase = strategy.stages.findIndex((phase) => phase.methods.includes(method));
  const illustration = methodCharts[method.id];
  const methodKey = `methods.${method.id}`;
  const notes =
    illustration?.marks.map((mark, i) => ({
      mark,
      value: t(`${methodKey}.value${i + 1}`),
      text: t(`${methodKey}.note${i + 1}`),
    })) ?? [];
  const strategyKey = `strategies.${strategy.id}`;
  const running = autoplay && visible;

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const motion = window.matchMedia(reducedMotionQuery);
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
        return visitMethod(current, current.step + 1);
      }
      return { strategy: (current.strategy + 1) % strategies.length, step: 0, seen: [] };
    });
  }

  function selectStrategy(index: number) {
    setPosition({ strategy: index, step: 0, seen: [] });
    setReplay((previous) => previous + 1);
    setAutoplay(!window.matchMedia(reducedMotionQuery).matches);
  }

  function selectMethod(step: number) {
    setAutoplay(false);
    setPosition((current) => visitMethod(current, step));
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
          <SectionHeading
            title={
              <span id="analysis-strategies-title">
                {t('title')}
                <br />
                {t('titleContinuation')}
              </span>
            }
            description={t('description')}
            align="left"
          />
          <SectionLink href="/documentation/analysis/methods/#choose-a-strategy">{t('exploreMethods')}</SectionLink>
        </div>
        <StrategyScoreboard strategies={strategies} />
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
                onClick={() => selectStrategy(index)}
              >
                {strategyIcons[id] ? (
                  <img
                    className={styles.strategyIcon}
                    src={strategyIcons[id]}
                    alt=""
                    width="22"
                    height="22"
                  />
                ) : null}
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

        <div className={styles.stage} id="analysis-strategy-stage" ref={stageRef}>
          <div key={strategyRun} className={styles.workflow}>
            <div className={styles.question}>
              <div className={styles.questionMeta}>
                {t.has(`${strategyKey}.context`) && <p>{t(`${strategyKey}.context`)}</p>}
                <button
                  type="button"
                  className={styles.workflowToggle}
                  aria-controls="analysis-strategy-workflow"
                  aria-expanded={workflowExpanded}
                  onClick={() => setWorkflowExpanded((expanded) => !expanded)}
                >
                  {t(workflowExpanded ? 'collapseWorkflow' : 'expandWorkflow')}
                </button>
              </div>
              <h3>{t.has(`${strategyKey}.question`) ? t(`${strategyKey}.question`) : strategy.name}</h3>
            </div>
            <ol
              className={styles.pipeline}
              id="analysis-strategy-workflow"
              aria-label={t('methodPipeline')}
              data-expanded={workflowExpanded}
            >
              {strategy.stages.map((phase, index) => {
                const active = index === currentPhase;
                const complete = phase.methods.length
                  ? phase.methods.every((option) => position.seen.includes(methods.indexOf(option)))
                  : index < currentPhase;
                const state: PlayState = active ? 'current' : complete ? 'complete' : 'waiting';
                const key = `stages.${phase.key}`;
                return (
                  <li key={phase.key} data-state={state} aria-current={active ? 'step' : undefined}>
                    <StageMarker
                      key={active ? position.step : state}
                      state={state}
                      running={running}
                      advance={advance}
                    />
                    <strong>
                      {t.has(`${key}.title`) ? t(`${key}.title`) : phase.heading}
                      <span className={styles.srOnly}> · {t(`playState.${state}`)}</span>
                    </strong>
                    {(active || !phase.methods.length) && t.has(`${key}.guidance`) && <p>{t(`${key}.guidance`)}</p>}
                    {phase.methods.length > 0 && (
                      <div className={styles.choices}>
                        {phase.methods.map((option) => {
                          const step = methods.indexOf(option);
                          const selected = step === position.step;
                          const status: PlayState = selected
                            ? 'current'
                            : position.seen.includes(step)
                            ? 'complete'
                            : 'waiting';
                          return (
                            <button
                              type="button"
                              key={option.id}
                              aria-pressed={selected}
                              data-state={status}
                              aria-description={t(`playState.${status}`)}
                              aria-controls="analysis-strategy-evidence"
                              onClick={() => selectMethod(step)}
                            >
                              <svg
                                viewBox="0 0 10 10"
                                width="10"
                                height="10"
                                aria-hidden="true"
                                data-running={selected && running}
                              >
                                {status === 'complete' ? (
                                  <path
                                    d="m1.5 5 2.1 2.1 4.9-5"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                ) : (
                                  <circle cx="5" cy="5" r={selected ? 3.4 : 1.6} pathLength="1" fill="currentColor" />
                                )}
                              </svg>
                              {option.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          <div className={styles.conversation} id="analysis-strategy-evidence">
            {illustration ? (
              <div className={styles.exchange} key={slide}>
                <p className={styles.promptBubble}>{t(`${methodKey}.question`)}</p>
                <figure className={styles.replyBubble}>
                  <h4>{method.name}</h4>
                  <div className={styles.chartSurface}>
                    <div className={styles.chartMeta}>
                      <span>{t(`${methodKey}.chartTitle`)}</span>
                      <div className={styles.legend}>
                        {illustration.chart.type === 'line' &&
                          illustration.chart.series.map(
                            ({ label, color }) =>
                              label && (
                                <span key={label} style={{ '--swatch': plotColors[color ?? 'blue'] } as CSSProperties}>
                                  {t(`chartLabels.${label}`)}
                                </span>
                              )
                          )}
                        {illustration.chart.type === 'variance' && (
                          <>
                            <span style={{ '--swatch': plotColors.violet } as CSSProperties}>
                              {t('chartLabels.previous')}
                            </span>
                            <span>{t('chartLabels.current')}</span>
                          </>
                        )}
                        {illustration.chart.type === 'composition' &&
                          illustration.chart.parts.map((key, i) => (
                            <span
                              key={key}
                              style={{ '--swatch': i ? plotColors.violet : plotColors.mint } as CSSProperties}
                            >
                              {t(`chartLabels.${key}`)}
                            </span>
                          ))}
                        {illustration.chart.type === 'dumbbell' && (
                          <>
                            <span>{t('chartLabels.planA')}</span>
                            <span style={{ '--swatch': plotColors.violet } as CSSProperties}>
                              {t('chartLabels.planB')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <StrategyChart
                      chart={illustration.chart}
                      label={(key) => t(`chartLabels.${key}`)}
                      title={t(`${methodKey}.chartTitle`)}
                      notes={notes}
                    />
                  </div>
                  <figcaption className={styles.finding}>{t(`${methodKey}.finding`)}</figcaption>
                </figure>
              </div>
            ) : (
              <a className={styles.promptBubble} href={method.href}>
                {method.name} ↗
              </a>
            )}
          </div>
          <span className={styles.srOnly} aria-live={autoplay ? 'off' : 'polite'} aria-atomic="true">
            {method.name}
            {illustration && ` · ${t(`${methodKey}.finding`)}`}
          </span>
        </div>
      </div>
    </section>
  );
}
