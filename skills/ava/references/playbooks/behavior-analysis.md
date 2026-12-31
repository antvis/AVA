# Behavioral analysis

Use this playbook to investigate event sequences, funnel attrition and retention. Define the start and end of an episode and identify the entity you can track throughout it.

## Assess the available evidence

Verify the entity key, episode boundaries, event definitions and timestamp precision. Check the number of events, unique entities, records per entity and duration of follow-up. Distinguish repeated behavior from retries and duplicate ingestion. Period aggregates support [comparisons of volume or composition](change-attribution.md), but cannot identify individual transitions.

## Choose a comparison

| Analytical question | Required evidence and method | Sensitivity checks |
| --- | --- | --- |
| Which events precede or follow a given state? | Establish a reliable event order within each episode. Inspect initial and terminal events, episode length and coverage. Compare destinations by origin using [transitions between consecutive events](../methods/behavior/event-transitions.md). | Separate self-transitions from changes of state. Compare transition-weighted estimates with estimates that weight each entity equally. For complete paths, count observed sequences directly. Combining frequent transitions across entities can produce a path no entity followed. |
| Which required step accounts for the most attrition? | Define entry criteria, stage order, permitted intervening events, follow-up duration and reentry rules. Use an [ordered funnel](../methods/opportunity/funnel-bottleneck.md) to measure stage reach, conditional conversion and completion. | Report the absolute loss and conditional drop-off rate separately. If timing affects the conclusion, align follow-up windows and compare waiting times. Sequence numbers alone cannot establish elapsed time. |
| Which cohort reaches a first outcome within a fixed time? | Compare [fixed-horizon outcomes](../methods/behavior/fixed-horizon-outcomes.md) from each entry timestamp. Keep entries without an outcome in the cohort. | Check observation coverage for the last entrant in each cohort. Include early completions only when follow-up is complete for everyone. |
| Do entities return after initial entry? | Require stable identifiers across periods. Define the qualifying entry and return events. Compare [cohort retention](../methods/behavior/cohort-retention.md) at the same elapsed time since entry. | Distinguish retention in a specific period, uninterrupted retention and any return by a cutoff. Check that follow-up is complete before classifying an entity as lost. |

## Interpretation and validation

- The last recorded event marks the end of observation. To infer churn, establish an explicit exit event or inactivity criterion, the maximum waiting time and sufficient follow-up. With session identifiers alone, restrict conclusions to within-session behavior.
- Reconcile denominators and check for double counting. Apply consistent eligibility and follow-up across groups. Assess whether unusually long episodes or the mix of entry cohorts drives the result. [Validate subgroups independently](segment-discovery.md) before generalizing from outcome-based selection.
- Report the key path or stage, counts, conditional probabilities, comparable observation windows and coverage gaps. To prioritize interventions, estimate feasible gains through [opportunity assessment](opportunity-discovery.md). Temporal ordering alone cannot establish an intervention effect.
