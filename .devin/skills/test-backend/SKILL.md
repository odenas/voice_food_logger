---
name: test-backend
description: Check capture, processing and compatibility without calling Gemini, locally or in owner-only staging.
argument-hint: "[local|staging]"
---

Start at the repository root. Read AGENTS.md. Default to local. Never use production, call a model or webhook, upload scripts, change access or delete data. Stop on failure.

1. Run `node --check apps-script/Code.js`, `node --check apps-script/Extraction.js`, `node --check staging/ReleaseChecks.js` and `node --test apps-script.test.cjs`. Report failed assertions and test counts. This is a simulated spreadsheet. Stop here in local mode. Model benchmarks are separate and do not gate capture.
2. For staging require the separate `.staging/` clasp configuration, owner-only manifest, local `StagingTests.js` guard verifying script ID, synthetic spreadsheet ID and time zones, and disabled staging timers. Check the guard syntax and compare each of `apps-script/Code.js`, `apps-script/Extraction.js` and `staging/ReleaseChecks.js` with its `.staging/` counterpart using `git diff --no-index --exit-code`. Run `clasp status` inside `.staging/`. Local files do not verify remote content. If stale or the upload is unknown, stop and recommend `/deploy-backend staging`.
3. Explain the full suite appends 6 synthetic Logs and 5 Submissions rows, including one intentionally pending and one intentionally failed record. It edits only its own synthetic correction fixture and makes zero Gemini calls. Ask the owner to refresh the staging Apps Script editor, select `runStagingTests`, run once and share pass/fail lines without identifiers. Individual checks are `testCapture`, `testProcessing` and `testCompatibility`. Never run `doPost` or the scheduled worker directly.
4. Require all three passes. The deliberate invalid fixture emits a warning during processing; the suite checks the transcript survives. Preserve existing rows on failure. Report editor checks separately from Android device and deployed HTTP tests. Never treat fixture scores as real model performance.
