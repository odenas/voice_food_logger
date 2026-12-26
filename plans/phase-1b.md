# Phase 1B: Extract multiple structured events

Build on Phase 1A without changing the two-button workflow. One voice submission can describe several events, but ingredients in one meal must not inflate the meal count. Develop against synthetic data only.

## Local implementation (not deployed)

The runtime prompt and validation live in `apps-script/Extraction.js`. The prompt below is a design reference, not loaded at runtime. New clients opt in explicitly. `Submissions` G–L hold event count, parser version, event schema version, model, parsed time and request mode. `Logs` H–U hold event ID, occasion ID, logged time, zone, subtype, value, unit, duration in minutes, intensity, tags, time source, precision, attributes and correction flag. No historical backfill.

Food ingredients use `source: reported` or `source: inferred`. Generic bread may be inferred from a sandwich, but neither its quantity nor its grain type. Only reported ingredient groups contribute to the Tags column. See the [sandwich fixture](examples/sandwich.json).

- [Extraction schema](phase-1b.schema.json) and [prompt](phase-1b.prompt.txt) describe model output, not the HTTP envelope. Composite dishes retain the dish name in details and list individual ingredients in items. For food, omitted, null and empty ingredient lists all mean ingredients were not reported. Discard `intensity` outside exercise before persistence. Metadata: `parserVersion=2.1.2`, `eventSchemaVersion=2`, `model` and `parsedAt` (UTC). The backend supplies these fields, not Gemini. Keep API `schemaVersion=2` and opt in with `capabilities: ["multiEvent"]`. Multi-event requests use `v1beta` with a Gemini-compatible `responseJsonSchema` subset. Gemini rejected the larger generation schema for complexity. The compact schema leaves the 32-event limit, category-specific subcategories and food-group vocabulary to server validation, alongside timing and measurement rules. Older requests stay on `v1`.
- Retry only Gemini HTTP 429, 500, 502, 503 and 504, at most three retries within a 30-second Gemini budget. Honor Retry-After and use 1/2/4-second backoff plus jitter. Exhaustion or transport exceptions return `service_unavailable`; permanent HTTP failures return `service_error`. Neither is a parser failure. Keep prepared submissions recoverable after spreadsheet write failures. The Android client allows 60 seconds for reads and 75 seconds per call.
- For the new capability, use separate `date` and nullable `time` in responses. Show `Dinner · Jan 1 · time unknown` instead of midnight. Keep the original `timestamp` contract for legacy and non-opted-in clients. For `date_only`, `part_of_day` and `unknown` precision, normalize a missing or string-valued model clock to null before persistence. Empty times become blank cells, never zero. Other precisions require valid HH:mm:ss. Default submission times remain distinguishable from reported times. Omit unknown, default and date-only times from precise timing analysis.
- Generate `eventId = logId + ':e' + oneBasedIndex` and `occasionId = logId + ':o' + occasion` once when preparing the result. Persist both in `Logs`. Count distinct occasions with consumed food, not rows. Exclude skipped meals. A shared occasion does not imply that every item was consumed. Never group across submissions solely by matching timestamps.
- Validate dates, time zones, units and category semantics in code as well as validating shape. Do not infer drug names or doses. Preserve nulls, explicit zero and reported units separately from normalized values.

Synthetic examples use `2026-01-02T14:00:00-08:00` in `America/Los_Angeles`:

| Transcript | Expected output |
|---|---|
| At 8 AM for breakfast I had oatmeal with blueberries, coffee and took 4 g of creatine. | [Three events, one occasion](examples/breakfast.json) |
| I went to bed yesterday at 11 PM and woke up today at 6:30 AM. At 7 AM today I weighed 150 pounds. | [Sleep and weight](examples/sleep-weight.json): `timePhrase` is optional; date, nullable time, source and precision remain required. |
| I had dinner yesterday. | [Date only, no invented time](examples/dinner.json) |
| I skipped medication A this morning. An hour ago I took 5 mg of medication B. | [Two actions and occasions](examples/medication.json) |

## Compatibility and parsing

1. Preserve legacy text replies and the Phase 1A v2 contract. The installed Android client accepts exactly one event. Require an explicit multi-event capability on new requests before returning arrays with multiple events. Keep one-event extraction for older clients. Update Android to validate the entire nonempty array and show a concise confirmation with category and parsed time for each event. Retain the transcript on failure.
2. Keep the extraction prompt in a dedicated version-controlled source file. Record parser version, event schema version, configured model and parsed-at timestamp with the result in `Submissions`, separately from the API version. Never relabel old results or change provenance on replay.
3. Retain food, exercise, mood status, physical status, weight and general note. Add beverage, sleep, supplement and medication as distinct top-level categories. Define controlled subcategories and food tags. Split distinct activities and observations, not individual ingredients.
4. For supplements and medications, extract the substance, explicit dose, original unit and reported action (taken, skipped, started, stopped or dose changed). Never infer a missing dose or treat a skipped dose as taken. Keep quantities and ratings null when unstated. Preserve qualitative descriptions and distinguish estimates from measurements.

## Storage and recovery

- Preserve `Logs` A–G, including Log ID in G. Append a stable event ID, logging time, zone, subtype, numeric value, unit, duration, intensity, tags, time source, precision, attributes and correction flag. Keep one `Submissions` row per request and add the event count and provenance fields.
- Resolve relative dates against the original phone time and zone. Mark approximate and default times. Normalize units separately from original values and compute durations in code. Distinguish time in bed from actual sleep.
- Validate and persist the complete prepared event array with stable IDs before appending event rows. Reconcile retries by event ID, not just Log ID. Resume partial writes without re-parsing or duplicating rows. Mark processed only after all events are saved. Preserve the original submission on failure.

## Acceptance

Test a multi-ingredient meal plus a walk, mood plus energy, missing portions, overnight sleep, weight conversion and a note without a timestamp. Include `4 g of creatine` as a supplement, a medication with an explicit dose, an unspecified dose, a skipped medication and a mixed meal/supplement utterance. Check event counts, provenance, nulls, time precision, linkage, partial-write recovery, duplicate replay and legacy, v2 and multi-event clients. Verify on staging before rollout. Defer the regimen registry, historical reclassification and production backfill to Phase 1C.
