/**
 * Chart names, use cases and data requirements for GPT-Vis.
 */

import chartNames from './chart-names.json';

import type { ChartTypeDefinition } from '../types';

const charts: Omit<ChartTypeDefinition, 'name'>[] = [
  {
    type: 'line',
    features: ['比较', '趋势分析'],
    useCases: ['展示数值随时间或有序类别的变化', '分析事物随时间变化的趋势'],
    dataRequirements: ['需要一个时间字段或分类字段', '至少一个数值字段'],
    limitations: ['变量数值大多情况下为 0 时不适用'],
  },
  {
    type: 'column',
    features: ['比较', '分布', '排名'],
    useCases: ['对分类数据进行数值比较', '尤其是当数值比较接近时'],
    dataRequirements: ['需要一个分类变量和一个数值变量'],
    limitations: ['不能是连续型变量'],
  },
  {
    type: 'bar',
    features: ['比较', '分布', '排名'],
    useCases: ['分类数据比较', '特别适合分类名称较长或分类数量较多的情况'],
    dataRequirements: ['需要一个分类变量和一个数值变量'],
    limitations: ['不适合显示连续型变量关系', '不适合强调趋势'],
  },
  {
    type: 'pie',
    features: ['占比', '成分分析'],
    useCases: ['显示组成部分占整体的比例', '强调某部分在整体中的占比'],
    dataRequirements: ['需要一个分类字段和一个数值字段', '分类应构成一个整体'],
    limitations: [
      '变量相互独立不构成整体时不适用',
      '不能表现趋势',
      '数值接近时难以分辨',
      '类别过多时（建议不超过 5 个）不适用',
    ],
  },
  {
    type: 'area',
    features: ['比较', '趋势分析'],
    useCases: ['体现连续自变量下数据趋势变化', '同时观察数据总量变化'],
    dataRequirements: ['需要时间序列或有序数据'],
    limitations: ['自变量不是顺序性变量时不适用'],
  },
  {
    type: 'scatter',
    features: ['相关性分析', '分布'],
    useCases: ['发现两个变量之间的关系或趋势', '显示数据分布', '检测异常值'],
    dataRequirements: ['需要两个数值变量'],
    limitations: ['只有一个变量，或分类数据时不适用'],
  },
  {
    type: 'dual-axes',
    features: ['多维对比', '趋势分析'],
    useCases: ['同时展示两个不同量级的数据'],
    dataRequirements: ['需要多个数值序列'],
    limitations: ['两个序列量级相近或含义无关时不适用，应使用 line 或 column'],
  },
  {
    type: 'histogram',
    features: ['分布分析'],
    useCases: ['显示数据分布'],
    dataRequirements: ['连续数值数据'],
    limitations: ['需要原始观测值，不适用于已聚合的计数或分类数据'],
  },
  {
    type: 'boxplot',
    features: ['分布分析', '异常检测'],
    useCases: ['显示数据分布和异常值'],
    dataRequirements: ['连续数值数据', '可按分类分组'],
    limitations: ['每个分类需要多条观测值，每类只有一个值时不适用'],
  },
  {
    type: 'radar',
    features: ['多维对比'],
    useCases: ['多维度数据对比'],
    dataRequirements: ['多个维度的数值数据'],
    limitations: ['维度过多（建议 3-8 个）或系列过多时不适用'],
  },
  {
    type: 'funnel',
    features: ['流程分析', '转化分析'],
    useCases: ['展示流程转化率'],
    dataRequirements: ['有序的分类数据和对应数值'],
    limitations: ['阶段必须有序且数值递减，无序分类不适用'],
  },
  {
    type: 'waterfall',
    features: ['增减变化分析'],
    useCases: ['显示累计效应'],
    dataRequirements: ['分类数据和增减数值'],
    limitations: ['需要分类的增减值，无累计关系时不适用'],
  },
  {
    type: 'liquid',
    features: ['进度展示', '占比'],
    useCases: ['显示百分比或进度'],
    dataRequirements: ['单个百分比数值'],
    limitations: ['只能展示单个 0-1 的百分比，多个数值不适用'],
  },
  {
    type: 'word-cloud',
    features: ['词频分析', '热点展示'],
    useCases: ['展示文本词频'],
    dataRequirements: ['文本和对应频次'],
    limitations: ['需要文本及词频，不适合精确比较数值'],
  },
  {
    type: 'violin',
    features: ['分布分析'],
    useCases: ['显示数据分布密度'],
    dataRequirements: ['连续数值数据'],
    limitations: ['每个分类需要多条观测值，每类只有一个值时不适用'],
  },
  {
    type: 'venn',
    features: ['集合交并关系'],
    useCases: ['显示集合关系'],
    dataRequirements: ['集合及其交集数据'],
    limitations: ['集合数量较多（建议不超过 4 个）时不适用'],
  },
  {
    type: 'treemap',
    features: ['层级占比', '结构分析'],
    useCases: ['显示层级数据占比'],
    dataRequirements: ['层级结构数据'],
    limitations: ['不适合负值，也不适合没有层级或占比意义的数据'],
  },
  {
    type: 'sankey',
    features: ['流向分析'],
    useCases: ['展示流量流向'],
    dataRequirements: ['源、目标、流量数值'],
    limitations: ['需要源、目标节点对，存在环路时不适用'],
  },
  {
    type: 'heatmap',
    features: ['二维矩阵比较'],
    useCases: ['用颜色比较两类维度交叉后的数值'],
    dataRequirements: ['需要行维度、列维度和每格一个预聚合数值'],
    limitations: ['缺失值不能用零代替；没有两个维度时不适用'],
  },
  {
    type: 'flow-diagram',
    features: ['有向步骤关系'],
    useCases: ['呈现明确的任务、流程或依赖步骤'],
    dataRequirements: ['需要命名节点和明确的源目标边'],
    limitations: ['不能凭行序推测流程；带权流量比较使用 sankey'],
  },
  {
    type: 'network-graph',
    features: ['节点关联'],
    useCases: ['呈现多对多关系与网络结构'],
    dataRequirements: ['需要命名节点和明确的源目标边'],
    limitations: ['只有节点名但没有关联证据时不适用'],
  },
  {
    type: 'indented-tree',
    features: ['层级浏览'],
    useCases: ['呈现目录、菜单等可逐层阅读的结构'],
    dataRequirements: ['需要一个根节点和明确的父子层级'],
    limitations: ['多父节点或环路应使用网络图'],
  },
  {
    type: 'mindmap',
    features: ['主题分解'],
    useCases: ['呈现中心主题和分支概念'],
    dataRequirements: ['需要根主题与有依据的子主题'],
    limitations: ['不应用来比较定量大小'],
  },
  {
    type: 'organization-chart',
    features: ['汇报关系'],
    useCases: ['展示岗位、部门及上下级'],
    dataRequirements: ['需要一个根节点和明确的汇报关系'],
    limitations: ['不能从同一部门或相似职位推断汇报关系'],
  },
  {
    type: 'fishbone-diagram',
    features: ['归类候选原因'],
    useCases: ['围绕一个结果整理已有原因假设'],
    dataRequirements: ['需要结果、原因分类及下级原因'],
    limitations: ['不能把假设说成已验证的因果关系'],
  },
  {
    type: 'table',
    features: ['数据展示', '查找'],
    useCases: ['展示详细数据明细'],
    dataRequirements: ['任意结构化数据'],
    limitations: [],
  },
  {
    type: 'summary',
    features: ['概括数据结论和关键指标'],
    useCases: ['明确请求可视化摘要或数据简报'],
    dataRequirements: ['有可概括的数据或指标'],
    limitations: ['普通问答或已明确指定其他图表的场景'],
  },
];

export const chartDefinitions: ChartTypeDefinition[] = charts.map((chart) => ({
  ...chart,
  name: chartNames[chart.type],
}));
