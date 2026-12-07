'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { SectionHeading, SectionLink } from './Section';
import type { SkillStrategy } from '../../lib/analysis-skill';
import { methodCharts, plotColors } from './analysisStrategyExamples';
import StrategyChart from './StrategyChart';
import StrategyScoreboard from './StrategyScoreboard';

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
const promptBubble =
  'max-w-[91%] justify-self-end rounded-[20px_20px_5px_20px] bg-[#f5fbff] px-[17px] py-2.5 text-[14px] leading-[1.45] font-[540] text-[#17384f] text-pretty max-[481px]:px-[13px] max-[481px]:py-2 max-[481px]:text-[13px]';

type Position = { strategy: number; step: number; seen: number[] };
type PlayState = 'complete' | 'current' | 'waiting';

function visitMethod(current: Position, step: number): Position {
  if (step === current.step) return current;
  const seen = current.seen.includes(current.step) ? current.seen : [...current.seen, current.step];
  return { ...current, step, seen };
}

function StageMarker({ state, running, advance }: { state: PlayState; running: boolean; advance: () => void }) {
  return (
    <svg
      className="absolute top-[var(--step-padding-block)] left-0 block size-5 text-[#627b8c] group-data-[state=complete]/phase:text-[#497385] group-data-[state=current]/phase:text-strategy-accent"
      viewBox="0 0 20 20"
      aria-hidden="true"
    >
      {state === 'current' ? (
        <>
          <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeOpacity=".23" strokeWidth="1.8" />
          <circle
            className="animate-strategy-progress [stroke-dasharray:1] data-[running=true]:[animation-play-state:var(--strategy-play-state,running)] motion-reduce:[animation-timing-function:steps(1,end)]"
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
      className="group/strategy mx-auto max-w-[var(--home-width)] px-[var(--home-gutter)] pt-2 pb-24 max-[741px]:pb-16
        [&_button:focus-visible]:[outline:2px_solid_var(--home-blue)]! [&_button:focus-visible]:outline-offset-2!
        forced-colors:[&_button[aria-pressed=true]]:[outline:2px_solid_Highlight]! forced-colors:[&_button[aria-pressed=true]]:outline-offset-[-2px]!"
      data-presented={hasEntered}
      onFocusCapture={(event) => {
        if (!playRef.current?.contains(event.target)) setAutoplay(false);
      }}
    >
      <div className="mb-[18px] grid grid-cols-1 items-center gap-2.5 pt-6 min-[901px]:mb-[30px] min-[901px]:grid-cols-[minmax(0,1fr)_auto] min-[901px]:gap-x-[60px] min-[901px]:gap-y-7 min-[901px]:pt-8
        [&_h2]:max-w-[690px] [&_h2]:text-balance max-[901px]:[&_h2]:[font-size:clamp(29px,4.4vw,36px)]!
        [&_a]:mt-3 [&_a]:text-[color:var(--home-blue)] [&_a:hover]:text-[color:var(--home-ink)]">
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
          <SectionLink href="/documentation/analysis/methods/#choose-a-playbook">{t('exploreMethods')}</SectionLink>
        </div>
        <StrategyScoreboard strategies={strategies} />
      </div>

      <div className="grid gap-3.5 min-[901px]:gap-5">
        <div className="flex w-full max-w-[940px] items-center justify-self-center gap-2.5 max-[741px]:gap-2">
          <div
            className="strategy-tab-indicator relative isolate grid min-w-0 flex-1 auto-rows-fr grid-cols-6 gap-[var(--tab-gap)] rounded-full bg-strategy-control p-[var(--tab-inset)]
              [--tab-gap:2px] [--tab-inset:4px] [--tab-column:var(--active-column)] [--tab-row:0] [--tab-columns:6] [--tab-rows:1]
              before:pointer-events-none before:absolute before:top-[var(--tab-inset)] before:left-[var(--tab-inset)] before:rounded-full before:bg-strategy-selection-tint
              motion-safe:before:transition-transform motion-safe:before:duration-[430ms] motion-safe:before:ease-strategy
              max-[741px]:grid-cols-3 max-[741px]:rounded-[26px] max-[741px]:[--tab-column:var(--compact-column)] max-[741px]:[--tab-row:var(--compact-row)] max-[741px]:[--tab-columns:3] max-[741px]:[--tab-rows:2] max-[481px]:[--tab-inset:3px]"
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
                className="group/tab relative flex min-h-[38px] items-center justify-center gap-1.5 rounded-full p-1.5 text-[13px] leading-[1.2] font-[550] text-strategy-muted hover:text-strategy-ink aria-pressed:font-[650] aria-pressed:text-strategy-ink
                  motion-safe:transition-colors motion-safe:duration-[180ms] motion-safe:ease-[ease] max-[961px]:text-[12px] max-[741px]:min-h-9 max-[481px]:gap-1 max-[481px]:px-[3px] max-[481px]:text-[11.5px] max-[376px]:flex-col max-[376px]:gap-0.5"
                aria-pressed={index === position.strategy}
                aria-controls="analysis-strategy-stage"
                onClick={() => selectStrategy(index)}
              >
                {strategyIcons[id] ? (
                  <img
                    className="shrink-0 group-aria-pressed/tab:saturate-[1.45] max-[481px]:size-[17px]"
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
            className="grid size-[42px] shrink-0 place-items-center rounded-full bg-strategy-ink text-white hover:bg-[#343a40] motion-safe:active:scale-[0.94] max-[481px]:size-9"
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
          className="relative grid grid-cols-1 overflow-hidden rounded-[clamp(28px,4vw,40px)] bg-strategy-stage
            min-[901px]:grid-cols-[minmax(0,0.74fr)_minmax(0,1fr)]
            [@media(hover:hover)]:has-[[data-strategy-chart]:hover]:[--strategy-play-state:paused]"
          id="analysis-strategy-stage"
          ref={stageRef}
        >
          <div
            key={strategyRun}
            className="grid min-w-0 content-center bg-[color:var(--home-panel-surface)] p-[clamp(24px,3vw,44px)] max-[961px]:px-[22px] max-[961px]:py-[26px] max-[901px]:px-6 max-[901px]:py-5 max-[481px]:px-4"
          >
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 min-[901px]:mb-0 min-[901px]:block">
                {t.has(`${strategyKey}.context`) && (
                  <p className="mb-0 text-[12px] font-[550] tracking-[0.035em] text-strategy-muted min-[901px]:mb-2">{t(`${strategyKey}.context`)}</p>
                )}
                <button
                  type="button"
                  className="inline-flex min-h-8 items-center text-xs font-semibold text-[color:var(--home-blue)] hover:underline min-[901px]:hidden"
                  aria-controls="analysis-strategy-workflow"
                  aria-expanded={workflowExpanded}
                  onClick={() => setWorkflowExpanded((expanded) => !expanded)}
                >
                  {t(workflowExpanded ? 'collapseWorkflow' : 'expandWorkflow')}
                </button>
              </div>
              <h3 className="text-[length:clamp(22px,2.1vw,27px)] leading-[1.18] font-[650]! tracking-[-0.035em]! text-strategy-ink text-balance
                [&:lang(zh-CN)]:font-[450]! [&:lang(zh-CN)]:tracking-normal! motion-safe:group-data-[presented=true]/strategy:animate-strategy-rise">
                {t.has(`${strategyKey}.question`) ? t(`${strategyKey}.question`) : strategy.name}
              </h3>
            </div>
            <ol
              className="mt-4 list-none p-0 [--step-padding-block:9px] max-[901px]:mt-3 max-[901px]:[--step-padding-block:7px] max-[901px]:data-[expanded=false]:[&>li]:before:hidden"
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
                  <li
                    key={phase.key}
                    className={`group/phase relative isolate py-[var(--step-padding-block)] pr-2.5 pl-[34px] max-[901px]:pl-[31px]
                      before:absolute before:top-[calc(var(--step-padding-block)_+_18px)] before:bottom-[calc(-1*var(--step-padding-block)_-_2px)] before:left-[9.5px] before:w-px before:bg-[#b0cbe2] last:before:hidden
                      data-[state=complete]:before:bg-[#96b8d2] data-[state=waiting]:before:bg-transparent data-[state=waiting]:before:bg-strategy-waiting-track
                      after:absolute after:inset-[1px_0_1px_22px] after:z-[-1] after:rounded-[14px_0_0_14px] data-[state=current]:after:bg-strategy-active-step
                      ${workflowExpanded || active ? '' : 'hidden min-[901px]:list-item'}`}
                    data-state={state}
                    aria-current={active ? 'step' : undefined}
                  >
                    <StageMarker
                      key={active ? position.step : state}
                      state={state}
                      running={running}
                      advance={advance}
                    />
                    <strong className="block text-[14px] leading-[1.4] font-[650] text-strategy-ink group-data-[state=current]/phase:text-[15px]">
                      {t.has(`${key}.title`) ? t(`${key}.title`) : phase.heading}
                      <span className="sr-only"> · {t(`playState.${state}`)}</span>
                    </strong>
                    {(active || !phase.methods.length) && t.has(`${key}.guidance`) && (
                      <p className={`mt-1 text-[13px] leading-[1.5] text-strategy-muted ${workflowExpanded ? '' : 'max-[480px]:hidden'}`}>
                        {t(`${key}.guidance`)}
                      </p>
                    )}
                    {phase.methods.length > 0 && (
                      <div className="mt-2 -ml-[7px] flex flex-wrap gap-x-1 gap-y-[3px]">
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
                              className={`group/method min-h-7 max-w-full items-center gap-1 rounded-[10px] px-[7px] py-1 text-start text-[12.5px] leading-[1.25] font-[550] text-[#3b444c] [overflow-wrap:anywhere]
                                hover:text-strategy-ink aria-[pressed=false]:hover:bg-[#e7ebef] aria-pressed:bg-strategy-selection aria-pressed:text-strategy-ink motion-safe:transition-colors motion-safe:duration-[180ms] motion-safe:ease-[ease]
                                ${workflowExpanded || selected ? 'inline-flex' : 'hidden min-[901px]:inline-flex'}`}
                              aria-pressed={selected}
                              data-state={status}
                              aria-description={t(`playState.${status}`)}
                              aria-controls="analysis-strategy-evidence"
                              onClick={() => selectMethod(step)}
                            >
                              <svg
                                className="shrink-0 group-data-[state=waiting]/method:text-[#627b8c] group-data-[state=complete]/method:text-[#497385]
                                  motion-safe:group-aria-pressed/method:animate-strategy-spin motion-safe:data-[running=true]:[animation-play-state:var(--strategy-play-state,running)]"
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
                                  <circle
                                    className={selected ? 'fill-none stroke-current [stroke-width:1.4] [stroke-linecap:round] [stroke-dasharray:0.7_0.3]' : undefined}
                                    cx="5"
                                    cy="5"
                                    r={selected ? 3.4 : 1.6}
                                    pathLength="1"
                                    fill="currentColor"
                                  />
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

          <div
            id="analysis-strategy-evidence"
            className="relative isolate grid min-w-0 content-center bg-strategy-conversation p-[clamp(14px,1.75vw,24px)] text-[color:var(--panel-ink)] [--panel-ink:#173752] [--panel-muted:#476279]
              before:pointer-events-none before:absolute before:inset-0 before:z-[-1] before:bg-strategy-reflection
              max-[961px]:p-3.5 max-[901px]:p-4 max-[481px]:px-[9px] max-[481px]:py-3.5"
          >
            {illustration ? (
              <div className="grid min-w-0 gap-2.5" key={slide}>
                <p className={promptBubble}>{t(`${methodKey}.question`)}</p>
                <figure className="mr-[clamp(4px,1vw,14px)] min-w-0 rounded-[7px_23px_23px_23px] bg-strategy-reply p-[clamp(16px,1.7vw,24px)] backdrop-blur-[12px] max-[481px]:mr-[3px] max-[481px]:px-2.5 max-[481px]:py-3.5">
                  <h4 className="text-[length:clamp(18px,1.6vw,23px)] leading-[1.25] font-[650] tracking-[-0.025em] text-[color:var(--panel-ink)] text-balance">{method.name}</h4>
                  <div
                    data-strategy-chart
                    className="mt-3 rounded-[14px] bg-strategy-chart text-[color:var(--panel-ink)]
                      [--panel-ink:#f2f6ff] [--panel-muted:#bfcee6] [--panel-base:#0d121b] [--plot-blue:#57a4ff] [--plot-pink:#ff67c5] [--plot-mint:#39f5b4] [--plot-violet:#b39cff] [--plot-gold:#ffc64f] [--plot-rule:#637a97] [--plot-track:#223046] [--plot-field:#131b28]"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-1 px-3.5 pt-3 text-[11.5px] leading-[1.4] text-[color:var(--panel-muted)]">
                      <span>{t(`${methodKey}.chartTitle`)}</span>
                      <div className="flex flex-wrap justify-end gap-3 text-[10px] text-[color:var(--panel-muted)] empty:hidden max-[481px]:gap-x-[7px] max-[481px]:gap-y-1
                        [&_span]:flex [&_span]:items-center [&_span]:gap-[5px] [&_span]:before:h-0.5 [&_span]:before:w-[11px] [&_span]:before:rounded-[1px] [&_span]:before:bg-[color:var(--swatch,var(--plot-blue))]">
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
                  <figcaption className="mt-3.5 text-[14px] leading-[1.55] text-[color:var(--panel-ink)] text-pretty [min-block-size:2lh] max-[481px]:mt-3 max-[481px]:text-[13px]">
                    {t(`${methodKey}.finding`)}
                  </figcaption>
                </figure>
              </div>
            ) : (
              <a className={promptBubble} href={method.href}>
                {method.name} ↗
              </a>
            )}
          </div>
          <span className="sr-only" aria-live={autoplay ? 'off' : 'polite'} aria-atomic="true">
            {method.name}
            {illustration && ` · ${t(`${methodKey}.finding`)}`}
          </span>
        </div>
      </div>
    </section>
  );
}
