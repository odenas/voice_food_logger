# Phase 1B: Capture first, extract later

The phone's job is to capture the user's words and confirm storage, not to approve an AI interpretation. Preserve the two-button workflow: record/stop, review and correct the draft, then save. No network call to Gemini is needed to confirm a new capture.

## Release verification

The deterministic staging checks passed for capture, processing, linked corrections and client compatibility. Production web app version 10 replaced version 9 at the same endpoint using revision `e40a5bf`. The owner verified the older client and formula linkage, enabled the five-minute worker, then confirmed that a transcript saved from the updated Pixel client appeared in `Logs` after background processing. The trigger runs against Apps Script Head, so rolling back the numbered web deployment alone does not roll back the worker. Model quality is evaluated separately from this release gate.

## Capture and review

- Android sends the Phase 1A v2 envelope with `capabilities: ["captureOnly"]`, a stable UUID, the reviewed transcript, the original submission timestamp with offset and the phone time zone. Retrying unchanged input keeps the same ID. Editing the text after an uncertain save creates a new submission on save; check the sheet first.
- Apps Script writes `Submissions` under a script lock and flushes before returning `success: true`, matching `logId`, `status: "stored"`, `message: "Transcript saved."` and `events: []`. A storage failure is not a successful capture. An extraction failure never retracts the receipt. Legacy and older v2 callers keep their synchronous response formats.
- Edit **Submissions D** to correct the text. New linked `Logs` rows use an exact ID lookup from column G into `Submissions` A:D for column F. Sorting does not depend on matching row numbers. No migration: existing cells and unlinked legacy events remain literal text.

## Background processing

After validating the bound staging script and sheet, the owner can run `processPendingSubmissions` manually or configure it in Apps Script → Triggers → Add Trigger → Time-driven → Minutes timer → Every 5 minutes. Create only one trigger per environment after approval. Do not enable it during the isolated staging test. Without a trigger, new captures remain pending until a manual run.

The worker processes up to five pending or prepared capture rows per pass. It uses the phone's original reference time and the text currently in D. A correction while Gemini is running prevents the stale result from being committed. Empty, invalid or failed model output leaves the transcript available. For `parse_failed`, `service_error` or `service_unavailable`, review the issue and set E to `pending` to retry. Do not reset `prepared` or `processed` rows. A prepared result is reused after partial writes; stable event IDs prevent duplicate rows. After processing, corrections to D update verbatim text, not derived categories, timestamps or details. Historical reclassification is deferred.

## Extraction contract

- Parser `2.2.0`, event schema `2`. [Schema](phase-1b.schema.json), [prompt reference](phase-1b.prompt.txt), runtime `apps-script/Extraction.js`. Use the compact Gemini generation schema and validate category-specific fields, time precision, units, groups and the 32-event limit in code. Retry transient HTTP errors within the existing bounded budget. Keep one `Submissions` row per request, with event count, parser and schema versions, model, parsed time and request mode in G–L.
- Categories: food, beverage, exercise, sleep, mood status, physical status, weight and general note. No medication or supplement categories. Standalone reported intake is one `food/other` event tagged `non_meal`. Exclude `non_meal` and `skipped` from meal counts. Never infer drug identity, dose, purpose or missing portions. Keep partial phrases as reported rather than completing them.
- Keep ingredients in one food event; distinguish reported items from strongly implied generic ingredients. Only reported groups contribute to food tags. Link related observations with an occasion ID scoped to the submission. Count distinct consumed food occasions, not individual rows.
- Resolve relative times locally. Broad periods, date-only and unknown times have blank clocks. No time reference defaults to the submission timestamp, marked `default`. Distinguish time in bed from sleep duration. Preserve original measurements alongside normalized values.
- `Logs` A–G keep date, time, day, category, details, verbatim lookup and Log ID. H–U hold event and occasion IDs, logging time, time zone, subtype, value, unit, duration in minutes, intensity, tags, time source, precision, attributes and correction flag.

## Synthetic acceptance examples

Use January 2, 2026 at 14:00 Pacific as reference. Test a [meal with coffee and a separate walk](examples/breakfast.json), [sandwich](examples/sandwich.json), [date-only dinner](examples/dinner.json), [tea](examples/tea.json), [soccer](examples/soccer.json), [overnight sleep](examples/sleep.json), [sleep and weight](examples/sleep-weight.json) and [non-meal intake](examples/medication.json). Verify save without Gemini, replay, edits, linked formulas, failure recovery and older client compatibility. Verify on staging before production. Release backend before phone.
