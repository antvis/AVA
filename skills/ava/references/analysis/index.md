# Method Index

All 41 methods, grouped by the question they answer. Each name links to its method block; read the target file's **Before You Start** before writing a query.

## Start here

| Method | Answers |
| --- | --- |
| [Data Profiling](quality.md#data-profiling) | Is the grain, key coverage, and freshness usable at all? |
| [Missing Values and Duplicate Keys](quality.md#missing-values-and-duplicate-keys) | Are missing or repeated keys inflating or hiding the result? |
| [Join Cardinality](quality.md#join-cardinality) | Will this join duplicate or drop rows? |
| [Category Normalization](quality.md#category-normalization) | Do unmapped labels understate a category? |
| [Word Frequency](quality.md#word-frequency) | Which terms recur, and are they broad or boilerplate? |

## Core

| Method | Answers |
| --- | --- |
| [Descriptive Statistics](metrics.md#descriptive-statistics) | What is a typical value, and how spread out is it? |
| [Grouped Summary and Overall Rate](metrics.md#grouped-summary-and-overall-rate) | What is the rate by group, and does it reconcile to the overall? |
| [Quantiles](metrics.md#quantiles) | Where are the tails, and is the mean representative? |
| [Concentration](metrics.md#concentration) | How few entities account for most of the total? |
| [Month-over-Month and Year-over-Year Comparison](trends.md#month-over-month-and-year-over-year-comparison) | How does this period compare with the prior one or the same period last year? |
| [Stratified Benchmarking](trends.md#stratified-benchmarking) | How does this team compare with true peers? |
| [Weekly Seasonality](trends.md#weekly-seasonality) | Which weekdays are structurally high or low? |
| [Quality and Cost Tradeoff](trends.md#quality-and-cost-tradeoff) | Which options are not dominated on quality and cost? |
| [Outlier Detection](diagnostics.md#outlier-detection) | Which points deviate from a comparable baseline? |
| [Change-Point Detection](diagnostics.md#change-point-detection) | When did a sustained level shift happen? |
| [Contribution Decomposition](diagnostics.md#contribution-decomposition) | Which segments contributed the change? |
| [Rate Change Decomposition](diagnostics.md#rate-change-decomposition) | Is the rate change from mix or from within-segment behavior? |
| [Root-Cause Leads](diagnostics.md#root-cause-leads) | Which slices moved most and deserve investigation? |

## Journey

| Method | Answers |
| --- | --- |
| [Ordered Funnel](funnels.md#ordered-funnel) | Where in a fixed sequence do entities drop out? |
| [Drop-Off by Step](funnels.md#drop-off-by-step) | Which step loses the most reach or efficiency? |
| [Event Paths](funnels.md#event-paths) | Which sequences do users actually take? |
| [Cohort Retention](retention.md#cohort-retention) | What share of a cohort returns at a given horizon? |
| [Repeat Visits](retention.md#repeat-visits) | Do visitors come back within the window? |
| [Observation Window Maturity](retention.md#observation-window-maturity) | Is the drop real, or is the window not mature yet? |
| [Kaplan–Meier Survival Curve](retention.md#kaplanmeier-survival-curve) | How long until the event when some subjects are censored? |

## Evidence

| Method | Answers |
| --- | --- |
| [Rank Correlation](inference.md#rank-correlation) | Is the relationship monotonic? |
| [Relationship Network](inference.md#relationship-network) | Which nodes are truly central in a weighted graph? |
| [Between-Group Test](inference.md#between-group-test) | Is the treatment-control difference real and large enough? |
| [Paired Evaluation](inference.md#paired-evaluation) | Did the candidate beat the baseline on matched cases? |
| [Sample Size and Minimum Detectable Effect](inference.md#sample-size-and-minimum-detectable-effect) | How many observations are needed, or what effect could this sample detect? |

## Forward

| Method | Answers |
| --- | --- |
| [Trend and Seasonal Decomposition](forecast.md#trend-and-seasonal-decomposition) | Is this change in the level, the weekday pattern, or the residual? |
| [Weekly-Naive Forecast](forecast.md#weekly-naive-forecast) | What does last week same-day predict, and how good is it? |
| [Baseline Backtest](forecast.md#baseline-backtest) | Which naive baseline is stronger on the holdout? |
| [Scenario Estimate](forecast.md#scenario-estimate) | What outcomes follow from stated assumptions? |
| [Sensitivity Analysis](forecast.md#sensitivity-analysis) | Which assumption swings the outcome most? |

## Structure

| Method | Answers |
| --- | --- |
| [RFM](segments.md#rfm) | Which customers are recent, frequent, and high-value? |
| [Clustering and Projection Inputs](segments.md#clustering-and-projection-inputs) | Is the feature input clean enough to fit? |
| [K-Means](segments.md#k-means) | Which entities group into k similar clusters? |
| [DBSCAN](segments.md#dbscan) | Which entities cluster by density, and which are noise? |
| [PCA](segments.md#pca) | How many dimensions carry the variance, and what do the axes mean? |
| [t-SNE](segments.md#t-sne) | What are the local neighborhoods? |
