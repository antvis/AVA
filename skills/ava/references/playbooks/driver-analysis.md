# Driver analysis

Check for scale effects, selection bias, reverse causation and target leakage. Plot paired observations at the same unit of analysis. Recompute the [correlation](../methods/association/correlation-matrix.md) after omitting each complete pair in turn and check for sign reversals. Leave the estimate null if fewer than three pairs remain or either variable is constant. When counts move together, normalize by exposure and check for mechanical correlation from a shared denominator.

**Derive testable predictions.** If scale explains a gap, it should shrink among similarly sized entities with comparable coverage. Find matched entities with opposite outcomes. Verify denominators, timing and conditions, then test the pattern across the full comparison set. For time series compare levels and first differences. If only levels correlate, check trend and seasonality. When a mechanism predicts a specific temporal sequence, use pre-outcome exposures and negative controls such as unaffected periods or populations.

Define the outcome, observation horizon and availability of each candidate factor. Determine whether the question concerns a metric identity or an observational association.

1. Apply [factor decomposition](../methods/contribution/factor-decomposition.md) to identities. For associations align predictors and outcomes by unit and sample. Check repeated entities, incomplete pairs, look-ahead bias and predictors containing the target.
2. Shortlist a few candidates. Inspect pairwise support and redundancy with a [correlation matrix](../methods/association/correlation-matrix.md). Check [nonlinearity](../methods/association/nonlinear-association.md), saturation, thresholds and outliers. When counts track scale, compare within-class shares or per-unit measures and check compositional constraints.
3. Choose substantively meaningful strata and test [within-stratum replication](../methods/association/stratified-association.md). For binary contrasts check [Simpson's paradox](../methods/association/simpsons-paradox.md), coverage and common support. Assess whether exposure or outcome determines the stratification variable.
4. Validate candidates and functional form on independent data. For observational results disclose confounding, reverse causation and scope. For forecasting or causal inference choose an appropriate [design](../statistics.md#assess-the-study-design), such as a temporal holdout, randomized experiment or justified quasi-experiment. Assess biases large enough to change the conclusion.

Report direction, magnitude, sample, scope, key counterexamples and the next testable hypothesis. Use stratified scatter plots on shared scales, correlation matrices or binned summaries. Distinguish measurements from hypotheses.

**Qualify the claim.** If a strong pooled relationship weakens or reverses within strata, restrict comparisons to overlapping predictor ranges. For repeated observations, cluster standard errors by entity. If excluding high-leverage observations or switching to rank correlation reverses the direction of the association, report only conditional associations. Without causal identification, frame any proposed intervention as a testable hypothesis.

For rollout, prespecify critical subgroups and adverse effects that would block expansion despite aggregate gains. Define pilot criteria for minimum practical benefit, insufficient evidence and stopping for local harm. Identify thresholds the decision-maker must supply.

**Treatment assignment and actual exposure.** Analyze randomized trials by intention to treat. Document crossover, dropout and nonadherence separately and check denominators. Self-selection confounds as-treated comparisons. For [pending outcomes](../methods/statistics/binary-rates.md#pending-outcomes), identify which could change the decision. Assess sampling variability, target population differences and implementation conditions before generalizing.
