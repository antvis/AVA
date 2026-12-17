import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import Report from './Report';

export const metadata = {
  title: '可视化能力升级前后对比 | AVA',
  description: '用同一批合成数据对照 AVA 两版的选图、标注和实际渲染结果，查看各题的输入、截图与检查依据。',
};

export default async function Page() {
  const file = join(process.cwd(), 'public/evals/visualization/snapshot.json');
  return <Report report={JSON.parse(await readFile(file, 'utf8'))} />;
}
