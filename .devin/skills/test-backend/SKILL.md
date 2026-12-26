---
name: test-backend
description: Run local Voice Food Logger backend checks and optionally guide the owner-only staging integration test.
argument-hint: "[local|staging]"
---

Start at the repository root. Read AGENTS.md. Default to local. Never use production, call the live webhook, upload scripts, alter permissions or delete test data. Stop on the first failure and report the failed check.

1. Run `node --check apps-script/Code.js` and `node --test apps-script.test.cjs`. Report test counts and failed assertions. These tests use simulated Google services. For local mode stop here.
2. For staging only, require the separate `.staging/` workspace, its own clasp configuration and staging-only test runner. If unavailable, ask the owner to supply the isolated workspace; do not substitute `apps-script/`. Check `node --check .staging/StagingTests.js` and `git diff --no-index --exit-code apps-script/<file> .staging/apps-script/<file>` for both `Code.js` and `Extraction.js`. Run `clasp status` from `.staging/` and confirm the owner-only manifest, guarded staging script and spreadsheet IDs, synthetic sheet, matching Los Angeles time zones and staging GEMINI_API_KEY property with the owner. Never request the key value. A local match does not verify remote content. If staging is stale or the uploaded revision is unknown, stop and recommend `/deploy-backend staging`.
3. Verify the runner includes multiEvent requests, ingredient sources, shared occasion IDs, provenance, date-only and replay checks. Stop if only Phase 1A tests are present. Explain expected Gemini calls and new synthetic rows based on the actual runner. Ask the owner to refresh the staging Apps Script editor, select `runStagingTests`, run it once, and share the pass/fail lines without secrets or personal data. Do not run `doPost` manually. No API-executable deployment is required for this editor workflow.
4. Wait for the actual result. Check legacy plain text, v2 categories and timestamps including midnight, duplicate replay, invalid input, linked rows and counts relative to the starting state. If interrupted, preserve existing rows, identify the first failure and avoid automatic retries. Report local tests, staging integration and HTTP/Android verification separately. An editor run exercises the handler directly, not the deployed HTTP endpoint.
