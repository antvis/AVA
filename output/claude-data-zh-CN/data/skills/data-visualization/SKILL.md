---
name: data-visualization
description: 用 Python（matplotlib、seaborn、plotly）制作读得懂的数据图表。适用于绘图、按数据选择图表、制作可正式发布的图形，以及应用无障碍和色彩设计原则。
user-invocable: false
---

# 数据可视化技能

> 中文译文，基于 Anthropic 英文原版。

介绍选图方法、Python 绘图示例、设计原则和无障碍要求。

## 图表选择指南

### 按数据关系选图

| 要表达的关系 | 首选图表 | 其他选择 |
|---|---|---|
| **随时间变化的趋势** | 折线图 | 面积图，适合展示累计量或构成 |
| **类别对比** | 纵向柱状图 | 横向条形图（适合类别较多时）、棒棒糖图 |
| **排名** | 横向条形图 | 点图、斜率图（比较两个时期） |
| **各部分占整体的比例** | 堆叠柱状图 | 矩形树图（有层级时）、华夫图 |
| **构成随时间的变化** | 堆叠面积图 | 百分比堆叠柱状图（突出占比） |
| **分布** | 直方图 | 箱线图（比较多组）、小提琴图、条带图 |
| **两个变量的相关关系** | 散点图 | 气泡图（用大小表示第三个变量） |
| **多个变量的相关关系** | 热力图（相关矩阵） | 成对关系图 |
| **地理分布** | 分级设色地图 | 气泡地图、六边形地图 |
| **流量或流程** | 桑基图 | 漏斗图（用于连续阶段） |
| **关系网络** | 网络图 | 弦图 |
| **实际表现与目标对比** | 子弹图 | 仪表图（仅展示一个 KPI） |
| **同时展示多个 KPI** | 小多图 | 使用独立图表的看板 |

### 哪些图表需要谨慎使用

- **饼图**。仅在类别少于 6 个且只需粗略比较时考虑。读者很难准确比较角度，通常用柱状图更清楚。
- **3D 图表**。避免使用。立体效果会干扰判断，且没有增加信息。
- **双轴图表**。谨慎使用，两个轴可能让人误以为序列之间存在相关关系。使用时明确标注两条轴。
- **类别较多的堆叠柱状图**。中间段缺少共同基线，很难比较。可改用小多图或分组柱状图。
- **环形图**。相较饼图略有改善，仍有角度比较的问题。最多用于展示单个 KPI。

## Python 绘图示例

### 初始化与样式

```python
import matplotlib.pyplot as plt
import matplotlib.ticker as mticker
import seaborn as sns
import pandas as pd
import numpy as np

# Professional style setup
plt.style.use('seaborn-v0_8-whitegrid')
plt.rcParams.update({
    'figure.figsize': (10, 6),
    'figure.dpi': 150,
    'font.size': 11,
    'axes.titlesize': 14,
    'axes.titleweight': 'bold',
    'axes.labelsize': 11,
    'xtick.labelsize': 10,
    'ytick.labelsize': 10,
    'legend.fontsize': 10,
    'figure.titlesize': 16,
})

# Colorblind-friendly palettes
PALETTE_CATEGORICAL = ['#4C72B0', '#DD8452', '#55A868', '#C44E52', '#8172B3', '#937860']
PALETTE_SEQUENTIAL = 'YlOrRd'
PALETTE_DIVERGING = 'RdBu_r'
```

### 折线图（时间序列）

```python
fig, ax = plt.subplots(figsize=(10, 6))

for label, group in df.groupby('category'):
    ax.plot(group['date'], group['value'], label=label, linewidth=2)

ax.set_title('Metric Trend by Category', fontweight='bold')
ax.set_xlabel('Date')
ax.set_ylabel('Value')
ax.legend(loc='upper left', frameon=True)
ax.spines['top'].set_visible(False)
ax.spines['right'].set_visible(False)

# Format dates on x-axis
fig.autofmt_xdate()

plt.tight_layout()
plt.savefig('trend_chart.png', dpi=150, bbox_inches='tight')
```

### 柱状图（对比）

```python
fig, ax = plt.subplots(figsize=(10, 6))

# Sort by value for easy reading
df_sorted = df.sort_values('metric', ascending=True)

bars = ax.barh(df_sorted['category'], df_sorted['metric'], color=PALETTE_CATEGORICAL[0])

# Add value labels
for bar in bars:
    width = bar.get_width()
    ax.text(width + 0.5, bar.get_y() + bar.get_height()/2,
            f'{width:,.0f}', ha='left', va='center', fontsize=10)

ax.set_title('Metric by Category (Ranked)', fontweight='bold')
ax.set_xlabel('Metric Value')
ax.spines['top'].set_visible(False)
ax.spines['right'].set_visible(False)

plt.tight_layout()
plt.savefig('bar_chart.png', dpi=150, bbox_inches='tight')
```

### 直方图（分布）

```python
fig, ax = plt.subplots(figsize=(10, 6))

ax.hist(df['value'], bins=30, color=PALETTE_CATEGORICAL[0], edgecolor='white', alpha=0.8)

# Add mean and median lines
mean_val = df['value'].mean()
median_val = df['value'].median()
ax.axvline(mean_val, color='red', linestyle='--', linewidth=1.5, label=f'Mean: {mean_val:,.1f}')
ax.axvline(median_val, color='green', linestyle='--', linewidth=1.5, label=f'Median: {median_val:,.1f}')

ax.set_title('Distribution of Values', fontweight='bold')
ax.set_xlabel('Value')
ax.set_ylabel('Frequency')
ax.legend()
ax.spines['top'].set_visible(False)
ax.spines['right'].set_visible(False)

plt.tight_layout()
plt.savefig('histogram.png', dpi=150, bbox_inches='tight')
```

### 热力图

```python
fig, ax = plt.subplots(figsize=(10, 8))

# Pivot data for heatmap format
pivot = df.pivot_table(index='row_dim', columns='col_dim', values='metric', aggfunc='sum')

sns.heatmap(pivot, annot=True, fmt=',.0f', cmap='YlOrRd',
            linewidths=0.5, ax=ax, cbar_kws={'label': 'Metric Value'})

ax.set_title('Metric by Row Dimension and Column Dimension', fontweight='bold')
ax.set_xlabel('Column Dimension')
ax.set_ylabel('Row Dimension')

plt.tight_layout()
plt.savefig('heatmap.png', dpi=150, bbox_inches='tight')
```

### 小多图

```python
categories = df['category'].unique()
n_cats = len(categories)
n_cols = min(3, n_cats)
n_rows = (n_cats + n_cols - 1) // n_cols

fig, axes = plt.subplots(n_rows, n_cols, figsize=(5*n_cols, 4*n_rows), sharex=True, sharey=True)
axes = axes.flatten() if n_cats > 1 else [axes]

for i, cat in enumerate(categories):
    ax = axes[i]
    subset = df[df['category'] == cat]
    ax.plot(subset['date'], subset['value'], color=PALETTE_CATEGORICAL[i % len(PALETTE_CATEGORICAL)])
    ax.set_title(cat, fontsize=12)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)

# Hide empty subplots
for j in range(i+1, len(axes)):
    axes[j].set_visible(False)

fig.suptitle('Trends by Category', fontsize=14, fontweight='bold', y=1.02)
plt.tight_layout()
plt.savefig('small_multiples.png', dpi=150, bbox_inches='tight')
```

### 数字格式化辅助函数

```python
def format_number(val, format_type='number'):
    """Format numbers for chart labels."""
    if format_type == 'currency':
        if abs(val) >= 1e9:
            return f'${val/1e9:.1f}B'
        elif abs(val) >= 1e6:
            return f'${val/1e6:.1f}M'
        elif abs(val) >= 1e3:
            return f'${val/1e3:.1f}K'
        else:
            return f'${val:,.0f}'
    elif format_type == 'percent':
        return f'{val:.1f}%'
    elif format_type == 'number':
        if abs(val) >= 1e9:
            return f'{val/1e9:.1f}B'
        elif abs(val) >= 1e6:
            return f'{val/1e6:.1f}M'
        elif abs(val) >= 1e3:
            return f'{val/1e3:.1f}K'
        else:
            return f'{val:,.0f}'
    return str(val)

# Usage with axis formatter
ax.yaxis.set_major_formatter(mticker.FuncFormatter(lambda x, p: format_number(x, 'currency')))
```

### 用 Plotly 制作交互图表

```python
import plotly.express as px
import plotly.graph_objects as go

# Simple interactive line chart
fig = px.line(df, x='date', y='value', color='category',
              title='Interactive Metric Trend',
              labels={'value': 'Metric Value', 'date': 'Date'})
fig.update_layout(hovermode='x unified')
fig.write_html('interactive_chart.html')
fig.show()

# Interactive scatter with hover data
fig = px.scatter(df, x='metric_a', y='metric_b', color='category',
                 size='size_metric', hover_data=['name', 'detail_field'],
                 title='Correlation Analysis')
fig.show()
```

## 设计原则

### 颜色

- **让颜色传递信息**。用颜色编码数据。
- **突出关键发现**。用醒目的强调色突出重点，其他部分用灰色。
- **有序数据**。用同一色相从浅到深的渐变来表示大小。
- **以某个值为中心的数据**。用两种色相分别表示中心两侧，中心值使用中性色。
- **类别数据**。用易区分的色相，控制在 6–8 个以内。
- **避免只用红绿区分**。约 8% 的男性有红绿色觉障碍，优先用蓝色和橙色。

### 文字

- **在标题里说明发现**。“营收同比增长 23%”比“月度营收”更具体。
- **用副标题交代背景**。注明日期范围、筛选条件和数据来源。
- **让轴标签易读**。尽量缩短或换行，避免旋转 90 度。
- **给关键数据点加数值标签**。只标能帮助读者准确理解的点。
- **用注释指出具体发现**。在相应数据点附近放简短说明。

### 布局

- **减少视觉干扰**。去掉没有传递信息的网格线、边框和背景。
- **按有意义的顺序排序**。月份、流程阶段等按自然顺序排列，其他类别按数值排序。
- **选择合适的宽高比**。时间序列通常宜宽一些（3:1 至 2:1），对比图可以更接近正方形。
- **给图表留白**。避免把图挤在一起。

### 准确性

- **柱状图从零起算**。只画 95 到 100 会夸大约 5% 的差异。
- **折线图可以使用非零基线**。数据的变化范围本身有意义时，可使用非零起点。
- **各面板刻度一致**。多张图做对比时使用同样的坐标范围。
- **展示不确定性**。适当使用误差线、置信区间或范围。
- **标注坐标轴**。明确告诉读者数字表示什么。

## 无障碍要求

### 色觉障碍

- 同时用颜色以外的方式区分数据系列。
- 可使用纹理填充、实线或虚线等线型，或直接加标签。
- 用 Coblis、Sim Daltonism 等工具模拟色觉障碍并检查效果。
- 可用色觉友好的调色板 `sns.color_palette("colorblind")`。

### 屏幕阅读器

- 提供替代文本，写清图表中的关键发现。
- 在图表旁提供对应的数据表。
- 使用能准确说明内容的标题和标签。

### 通用无障碍要求

- 确保数据元素和背景之间有足够的对比度。
- 标签字号至少为 10pt，标题至少为 12pt。
- 给依靠空间位置表达的信息加上标签。
- 考虑打印场景，检查黑白版是否仍然读得懂。

### 无障碍检查清单

分享图表前检查以下各项。
- [ ] 去掉颜色后，仍可用纹理、标签或线型区分系列。
- [ ] 在标准缩放比例下，文字清晰可读。
- [ ] 标题写明图表揭示的发现。
- [ ] 坐标轴标注了单位。
- [ ] 图例清楚，且不遮挡数据。
- [ ] 已注明数据来源和日期范围。
