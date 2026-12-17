/** Build the interactive report from the data embedded in the visualization guide. */
import { visualizationReport } from '@/content/docs/zh/visualization/overview.mdx';

import Report from './Report';

export const metadata = {
  title: '可视化能力升级前后对比 | AVA',
  description: '用同一批合成数据对照 AVA 两版的选图、标注和实际渲染结果，查看各题的输入、截图与检查依据。',
};

export default function Page() {
  return <Report report={visualizationReport} />;
}
