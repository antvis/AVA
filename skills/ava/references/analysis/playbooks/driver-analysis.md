# Driver Analysis / 驱动因素

## Objective

Identify which measured factors are associated with a target and understand the form and consistency of those relationships.

## When to Use

Use when comparing group performance, asking which factors relate to an outcome, or exploring a hypothesis raised during attribution or segment discovery. Define the outcome, its observation window, and when each candidate factor was available.

## Analysis Workflow

### 1. Establish the meaning and grain of the relationship

Use [Factor Decomposition](../methods/contribution/factor-decomposition.md) if the question is an arithmetic identity. Otherwise, align factors and the outcome at a common analytical unit. Audit missing pairs, repeated entities, and whether a candidate encodes the outcome directly or uses information from its observation window.

### 2. Screen and inspect candidate relationships

Use [Correlation Matrix](../methods/association/correlation-matrix.md) for a small numeric set, focusing on pairs that include the target. Report pair-specific support and check candidate redundancy. Use [Nonlinear Association](../methods/association/nonlinear-association.md) when a scatterplot suggests a threshold or saturation, or when a business hypothesis supports inspecting the shape even with a weak linear coefficient.

### 3. Check whether the relationship holds within relevant groups

Use [Stratified Association](../methods/association/stratified-association.md) with comparable, substantively relevant strata. For a binary comparison, use [Simpson’s Paradox](../methods/association/simpsons-paradox.md) to check for reversal and compare rates under common weights if the decision calls for a like-for-like comparison. For a weighted rate change across periods, [Structural Effect](../methods/contribution/structural-effect.md) can show how much arithmetic movement comes from changing weights.

### 4. Confirm what the evidence supports

Check whether the signal repeats in an independent period or population and whether missingness, range, outliers, or a shared trend offer another explanation. State the measurements or study design needed for a predictive or causal claim.

## Decision Rules

- A large coefficient on sparse, leaked, or narrowly scoped pairs is weak business evidence. Prefer relationships that survive coverage checks and hold in data relevant to the decision.
- Weak linear association can coexist with a meaningful nonlinear profile. Show the shape and its support before drawing a conclusion.
- A strong overall relationship with weak, mixed, or reversed within-stratum results calls for composition checks. Choose strata using domain knowledge and disclose their coverage.

## Expected Output

Give a short list of supported candidates with relationship direction or shape, pair count, missingness, comparison scope, and relevant stratum results. Use a matrix or table when the reader needs to compare several candidate factors. To explain the shape of a relationship, show the paired observations or a binned response with its support. State which hypothesis merits verification and what evidence could test it.

## Principles

Keep arithmetic allocation, descriptive association, and causal evidence distinct. Recommendations to intervene require evidence that the action can affect the outcome.
