# Phase 1D: Prepare reproducible daily feedback

Integrate phases 1A–1C first. Use corrected Events as the source of truth. No dashboard or AI-generated scoring in this phase.

1. Define local-day boundaries, the wake date for sleep, week start and eligibility by time precision. Exclude failed or duplicate events. Track coverage separately from zero and distinguish partial days from confirmed complete days.
2. Build a regenerable Daily tab. Count meals and snacks by occasion, not ingredient. Compute first and last caloric intake, eating window, food-group presence versus known servings, exercise minutes by intensity and weekly strength days. Summarize mood, symptoms, sleep and rolling weight trends with sample counts.
3. Add Config with versioned habit definitions, targets, units and daily or weekly windows. Cap progress at the target. Show completed, unmet and unknown separately. Do not grade mood, symptoms or weight. Keep meal-timing goals optional.
4. Recompute affected dates and dependent rolling windows after corrections or delayed entries. Provide a full rebuild and an optional versioned summary in the API without changing logging confirmation. Keep successful writes distinct from summary failures.

Acceptance: synthetic fixtures cover empty days, uncertain times, midnight, timezone changes, rest days, overlapping windows and a correction moving a meal to yesterday. Compare incremental results with a full rebuild and verify reruns create no duplicate rows.
