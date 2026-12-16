import type { Locale } from '../../lib/i18n';

// Six-task means on the chart's 0–10 scale, in the same order as the scoring table.
const reports = [
  { model: '', baseline: [6.34, 6.46, 5.88, 6.28, 7.12], skill: [7.71, 8.19, 8.30, 7.89, 8.03] },
  { model: 'GLM-5.3', baseline: [5.97, 7.60, 7.99, 7.58, 6.83], skill: [9.17, 9.48, 9.29, 8.11, 8.38] },
  { model: 'Kimi-K3', baseline: [6.47, 6.04, 4.94, 5.80, 7.50], skill: [6.53, 7.60, 8.43, 7.61, 7.71] },
  { model: 'DeepSeek V4.1 Flash', baseline: [6.60, 5.73, 4.69, 5.45, 7.02], skill: [7.43, 7.50, 7.17, 7.95, 8.00] },
];

const labels = [[175, 52], [295, 113], [254, 252], [96, 252], [55, 113]];

function points(scores: number[]) {
  return scores.map((score, i) => {
    const angle = (2 * Math.PI * i) / 5;
    const radius = score * 8.5;
    return [175 + radius * Math.sin(angle), 161 - radius * Math.cos(angle)].join(',');
  }).join(' ');
}

export default function AbilityChart({ locale }: { locale: Locale }) {
  const zh = locale === 'zh';
  const axes = zh
    ? ['分析可靠性', '分析专业性', '洞察质量', '叙事表达', '可视化']
    : ['Reliability', 'Methodology', 'Insight', 'Narrative', 'Visualization'];
  return (
    <div className="eval-radars">
      {reports.map(({ model, baseline, skill }) => {
        const title = model || (zh ? '三模型均分' : 'All models');
        return (
          <svg key={title} viewBox="0 0 350 285" role="img" textAnchor="middle" fontSize="13">
            <title>{title}</title>
            <desc>
              {zh ? '满分 10 分，未使用 → 使用 AVA Skill。' : 'Out of 10, without → with AVA Skill. '}
              {axes.map((name, i) => name + ' ' + baseline[i].toFixed(2) + ' → ' + skill[i].toFixed(2)).join(', ')}
            </desc>
            <text x="175" y="25" fontSize="16" fontWeight="600">{title}</text>
            <g stroke="#d4e1ef" fill="none">
              {[2, 4, 6, 8, 10].map((v) => <polygon key={v} points={points(Array(5).fill(v))} />)}
              {points([10, 10, 10, 10, 10]).split(' ').map((end) => <polyline key={end} points={'175,161 ' + end} />)}
            </g>
            <polygon points={points(skill)} stroke="#1265ce" strokeWidth="2" fill="#187bfa18" />
            <polygon points={points(baseline)} stroke="#607085" strokeWidth="2" strokeDasharray="5 3" fill="none" />
            {axes.map((axis, i) => (
              <g key={axis} transform={'translate(' + labels[i].join(' ') + ')'}>
                <text>{axis}</text>
                <text y="16" fill="#607085">
                  {baseline[i].toFixed(2)} <tspan fill="#1265ce" fontWeight="600">{skill[i].toFixed(2)}</tspan>
                </text>
              </g>
            ))}
          </svg>
        );
      })}
    </div>
  );
}
