# Phase 1B: Extract multiple structured events

Start after integrating 1A. Preserve the v2 envelope, legacy confirmation and original submission. Develop against synthetic data.

1. Version the extraction prompt and JSON schema. Return an events array. Split distinct activities and observations, but keep ingredients of one meal together. Retain existing categories; add sleep, beverage and medication. Define controlled subcategories, food tags and an explicit unknown value.
2. Preserve the six legacy event columns. Add stable event and log IDs, logging time, zone, subtype, numeric value, unit, duration, intensity, tags, time source, precision, attributes and correction flag. Store parser version with the original log.
3. Extract quantities and ratings only when stated. Keep estimates and qualitative labels distinct. Resolve relative dates against the submission's local time. Mark approximate and default times. Normalize units and compute durations in code. Keep sleep duration separate from time in bed.
4. Validate the complete array before writing. Link each row to the original log, update event count and return a concise confirmation for each category and parsed time. Preserve the raw log on failure.

Acceptance: fixtures cover a multi-ingredient meal plus a walk, mood plus energy, missing portions, overnight sleep, weight unit conversion and a note without a timestamp. Check event counts, nulls, time precision, IDs and both client response formats. Do not backfill production in this phase.
