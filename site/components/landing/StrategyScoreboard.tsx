import { useEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';
import type { SkillStrategy } from '../../lib/analysis-skill';
import styles from './AnalysisStrategies.module.css';

function FlipTile({ value }: { value: string }) {
  return (
    <span className={styles.flipTile} aria-hidden="true">
      <span className={styles.scoreFace}>{value}</span>
      <span className={styles.holdLeaf} data-face="–" />
      <span className={styles.topLeaf} data-face="–" />
      <span className={styles.bottomLeaf} data-face={value} />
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
    <dl className={styles.scoreboard} ref={board}>
      {metrics.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <span className={styles.srOnly}>{value}</span>
            <span className={styles.compactScore} aria-hidden="true">{value}</span>
            <FlipTile value={value === '∞' ? value : value.padStart(2, '0')} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
