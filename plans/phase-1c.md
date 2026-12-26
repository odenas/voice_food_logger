# Phase 1C: Make corrections and retries safe

Integrate 1A and 1B first. Use the spreadsheet as the correction interface.

1. Validate required fields, timestamps, category-specific ranges, units and payload size. Preserve missing versus zero. Write untrusted strings as literal text, including formula-like input. Return actionable errors without personal details in diagnostics.
2. Use Apps Script locking around ID reservation and commit, not around the model request. Handle concurrent retries, conflicting payloads, interrupted writes and expired pending states. Reconcile stored event IDs before retrying. Never duplicate a completed submission.
3. Track processing failures and support explicit retries using original time, zone and log ID. Preserve corrected rows with a checkbox or edit trigger. Track both original and corrected dates for future recomputation.
4. Build an anonymized or synthetic regression set with expected events. Compare parser versions in a separate staging tab. For historical rows without logging time, mark it unknown; do not reinterpret relative phrases against today's date. Review counts, discrepancies and protected rows before requesting approval for any migration.

Acceptance: simulate concurrent duplicates, partial writes, validation failures, formula-like text and manual edits. Verify one complete event set per ID after recovery and unchanged corrected records. No automatic overwrite of historical data.
