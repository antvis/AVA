import { type CSSProperties, useEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';
import type { SkillStrategy } from '../../lib/analysis-skill';

const flipLeaf =
  'absolute inset-x-0 hidden h-1/2 overflow-hidden [backface-visibility:hidden] before:absolute before:inset-x-0 before:h-12 before:bg-strategy-tile before:content-[attr(data-face)] motion-safe:group-data-[arrived=true]/scoreboard:block';
const lowerLeaf = `${flipLeaf} bottom-0 origin-top rounded-b-[11px] before:bottom-0`;

function FlipTile({ value }: { value: string }) {
  return (
    <span
      className={`relative hidden h-12 rounded-[11px] bg-strategy-tile text-center leading-[48px] font-[580] tracking-[-0.035em] text-strategy-ink tabular-nums [font-family:var(--font-body),sans-serif] perspective-[300px]
        after:absolute after:inset-x-0 after:top-1/2 after:z-[3] after:h-px after:bg-[#1c20251f] min-[901px]:block
        ${value === '∞' ? 'text-[42px]' : 'text-[34px]'}`}
      aria-hidden="true"
    >
      <span className="block">{value}</span>
      <span className={`${lowerLeaf} motion-safe:group-data-[arrived=true]/scoreboard:animate-strategy-uncover`} data-face="–" />
      <span
        className={`${flipLeaf} top-0 origin-bottom rounded-t-[11px] before:top-0 motion-safe:group-data-[arrived=true]/scoreboard:animate-strategy-flip-away`}
        data-face="–"
      />
      <span className={`${lowerLeaf} motion-safe:group-data-[arrived=true]/scoreboard:animate-strategy-flip-in`} data-face={value} />
    </span>
  );
}

export default function StrategyScoreboard({ strategies }: { strategies: SkillStrategy[] }) {
  const t = useTranslations('AnalysisStrategies.scoreboard');
  const board = useRef<HTMLDListElement>(null);
  useEffect(() => {
    const element = board.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        element.dataset.arrived = 'true';
        observer.disconnect();
      },
      { threshold: 0.6 }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const uniqueMethods = new Set(
    strategies.flatMap((strategy) => strategy.stages.flatMap((stage) => stage.methods.map((method) => method.id)))
  );
  const metrics = [
    { label: t('strategies'), value: String(strategies.length) },
    { label: t('methods'), value: String(uniqueMethods.size) },
    { label: t('combinations'), value: '∞' },
  ];

  return (
    <dl
      className="group/scoreboard flex flex-wrap gap-x-3.5 gap-y-1.5 min-[901px]:grid min-[901px]:w-[min(100%,302px)] min-[901px]:min-w-[274px]
        min-[901px]:grid-cols-3 min-[901px]:gap-2 min-[901px]:rounded-[22px] min-[901px]:bg-strategy-control min-[901px]:px-3.5 min-[901px]:pt-2.5 min-[901px]:pb-2"
      ref={board}
    >
      {metrics.map(({ label, value }, index) => (
        <div
          key={label}
          className="flex min-w-0 items-baseline gap-[5px] min-[901px]:flex-col min-[901px]:items-stretch min-[901px]:gap-0"
          style={{ '--strategy-flip-delay': `${index * 90}ms` } as CSSProperties}
        >
          <dt className="order-1 text-center text-[11px] leading-[1.4] font-[560] text-strategy-muted min-[901px]:mt-[5px]">{label}</dt>
          <dd>
            <span className="sr-only">{value}</span>
            <span className="text-sm font-semibold text-strategy-ink tabular-nums min-[901px]:hidden" aria-hidden="true">
              {value}
            </span>
            <FlipTile value={value === '∞' ? value : value.padStart(2, '0')} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
