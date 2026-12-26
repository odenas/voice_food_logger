# Phase 1B: Extract multiple structured events

Build on Phase 1A without changing the two-button workflow. One voice submission can describe several events, but ingredients in one meal must not inflate the meal count. Develop against synthetic data only.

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
