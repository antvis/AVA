---
name: create-viz
description: 用 Python 制作可用于正式发布的图表。适用于将查询结果或 DataFrame 绘成图、为趋势或对比选择图表类型、为报告或演示生成图表，以及制作支持悬停和缩放的交互图。
argument-hint: "<数据来源> [图表类型]"
---

# /create-viz 制作图表

> 中文译文，基于 Anthropic 英文原版。

> 遇到不熟悉的占位符，或要确认可以连接哪些工具，请查看 [连接器说明](../../CONNECTORS.md)。

用 Python 从数据生成正式发布所需的图表，确保内容清楚、数值准确、设计易读。

## 用法

```
/create-viz <数据来源> [图表类型] [附加要求]
```

## 工作流程

### 1. 理解需求

确认以下信息。

- **数据来源**是查询结果、粘贴的数据、CSV 或 Excel 文件，还是需要现场查询的数据。
- **图表类型**由用户指定，或根据问题推荐。
- **用途**可能是探索数据、演示、撰写报告，或作为看板的一部分。
- **读者**可能是技术团队、管理人员或外部相关人员。

### 2. 获取数据

**数据仓库已连接，且需要查询时**
1. 编写并执行查询。
2. 将结果载入 pandas DataFrame。

**用户粘贴或上传了数据时**
1. 把数据解析为 pandas DataFrame。
2. 按需清洗和准备数据，例如转换类型、处理空值。

**数据来自本次对话中前面的分析时**
1. 引用已经取得的数据。

### 3. 选择图表类型

用户未指定图表类型时，根据数据关系和要回答的问题推荐。

| 要表达的数据关系 | 推荐图表 |
|---|---|
| 随时间变化的趋势 | 折线图 |
| 不同类别的比较 | 柱状图，类别多时用横向条形图 |
| 各部分占整体的比例 | 堆叠柱状图或面积图。类别少于 6 个时可考虑饼图 |
| 数值分布 | 直方图或箱线图 |
| 两个变量的相关关系 | 散点图 |
| 两个变量随时间的对比 | 双轴折线图或分组柱状图 |
| 地理数据 | 分级设色地图 |
| 排名 | 横向条形图 |
| 流量或流程 | 桑基图 |
| 关系矩阵 | 热力图 |

如果图表类型是你推荐的，简要说明选它的原因。

### 4. 生成图表

根据需求选用 Python 库：

- **matplotlib + seaborn** 适合制作可正式发布的静态图表，默认使用。
- **plotly** 适合交互图表，用户要求交互时优先使用。

**代码要求**

```python
import matplotlib.pyplot as plt
import seaborn as sns
import pandas as pd

# Set professional style
plt.style.use('seaborn-v0_8-whitegrid')
sns.set_palette("husl")

# Create figure with appropriate size
fig, ax = plt.subplots(figsize=(10, 6))

# [chart-specific code]

# Always include:
ax.set_title('Clear, Descriptive Title', fontsize=14, fontweight='bold')
ax.set_xlabel('X-Axis Label', fontsize=11)
ax.set_ylabel('Y-Axis Label', fontsize=11)

# Format numbers appropriately
# - Percentages: '45.2%' not '0.452'
# - Currency: '$1.2M' not '1200000'
# - Large numbers: '2.3K' or '1.5M' not '2300' or '1500000'

# Remove chart junk
ax.spines['top'].set_visible(False)
ax.spines['right'].set_visible(False)

plt.tight_layout()
plt.savefig('chart_name.png', dpi=150, bbox_inches='tight')
plt.show()
```

### 5. 应用图表设计原则

**颜色**
- 使用统一、对色觉障碍读者友好的配色。
- 让颜色传递信息。
- 用对比色突出关键数据点或趋势。
- 用灰色弱化重要性较低的参考数据。

**文字**
- 在标题里写出图表揭示的结论，例如“营收同比增长 23%”。“按月营收”只说明了展示的指标。
- 确保坐标轴标签清晰易读，尽量避免旋转 90 度。
- 在有助于理解时，给关键数据点加数值标签。

**布局**
- 留出足够的空白和边距。
- 把图例放在不会挡住数据的位置。
- 类别有自然顺序时沿用该顺序，其余情况按数值排序。

**准确性**
- 柱状图的纵轴从零开始。
- 坐标轴有截断时清楚标出。
- 比较多个面板时使用统一的刻度。
- 采用合适的精度，避免显示到小数点后 10 位。

### 6. 保存并展示

1. 保存为 PNG，并用能说明内容的文件名命名。
2. 向用户展示图表。
3. 提供绘图代码，方便用户修改。
4. 给出可选的呈现方式，例如换图表、换分组或缩小时间范围。

## 示例

```
/create-viz 把过去 12 个月的月度营收画成折线图，突出变化趋势。
```

```
/create-viz 这是各产品的 NPS 数据。[粘贴数据] 请画横向条形图，按得分排列产品。
```

```
/create-viz 查询 orders 表，按星期几和小时绘制订单量热力图。
```

## 使用提示

- 想要悬停、缩放或筛选时，说明需要“交互式图表”，Claude 会用 plotly。
- 用于演示时可以直接说明，Claude 会加大字号并提高对比度。
- 可以一次请求多张图，例如“用 2×2 的布局展示以下四张图”。
- 图表会以 PNG 文件保存在当前目录。
