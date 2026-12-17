// Live GPT-Vis examples shared by the English and Chinese visualization guides.
'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { useLocale } from 'use-intl';

const GPTVisRenderer = dynamic(() => import('../GPTVisRenderer'), { ssr: false });

function refundComparison(zh: boolean) {
  const [east, north, south, southwest] = zh ? ['华东', '华北', '华南', '西南'] : ['East', 'North', 'South', 'SW'];
  return {
    type: 'column',
    title: zh ? '各区域退款额' : 'Refunds by region',
    data: [
      { category: east, value: 95 },
      { category: north, value: 92 },
      { category: south, value: 81 },
      { category: southwest, value: 65 },
    ],
    label: true,
    annotations: [{ type: 'highlight', data: [{ category: east }, { category: north }] }],
  };
}

function dailyRange(zh: boolean) {
  const [mon, tue, wed, thu] = zh ? ['周一', '周二', '周三', '周四'] : ['Mon', 'Tue', 'Wed', 'Thu'];
  return {
    type: 'line',
    title: zh ? '每日观测值与允许范围' : 'Daily readings and limits',
    data: [
      { time: mon, value: 10 },
      { time: tue, value: 14 },
      { time: wed, value: 15 },
      { time: thu, value: 20 },
    ],
    annotations: [
      {
        type: 'rangeOutside',
        range: [
          [mon, 8, 12],
          [tue, 9, 13],
          [wed, 11, 16],
        ],
        label: zh ? '超出上限 1' : '1 above limit',
      },
    ],
  };
}

interface ChartExampleProps {
  example: 'refunds' | 'daily-range';
  description: string;
  caption: string;
}

export default function ChartExample({ example, description, caption }: ChartExampleProps) {
  const zh = useLocale() === 'zh';
  const [failed, setFailed] = useState(false);
  const config = example === 'refunds' ? refundComparison(zh) : dailyRange(zh);

  return (
    <figure className="docs-viz-example">
      <div className="docs-viz-plot" role="img" aria-label={description}>
        {failed ? <p>{description}</p> : <GPTVisRenderer config={config} onError={() => setFailed(true)} />}
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
