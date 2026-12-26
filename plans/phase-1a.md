# Phase 1A: Protect the existing logger and version the API

Goal: evolve the phone and Apps Script independently without breaking the two-button workflow or losing the backend's category and event-time confirmation.

## Work in order

1. Obtain the Apps Script project ID from the owner (not the deployment URL). Authorize clasp interactively and pull the existing source and manifest into `apps-script/`. Review before staging. Keep OAuth files, deployment IDs, private endpoints, keys and personal data out of Git. Move runtime secrets to Script Properties. Record deployment and rollback steps without identifiers.
2. Confirm the active deployment version, access policy, sheet timezone and six existing columns: Date, Time, Day, Category, Details, Verbatim Text. Have the owner make a private backup and confirm row counts. Use a separate test deployment and synthetic sheet. Do not alter production or historical rows during development.
3. Define fixtures for legacy `{rawText}` requests with plain-text replies and v2 `{schemaVersion:2, logId, rawText, loggedAt, timeZone}` requests. Generate a UUID once per submission, keep it on retry, and capture an ISO timestamp with offset and an IANA zone. Anchor relative event times to that timestamp, not the eventual processing time.
4. Add a versioned Apps Script handler. Preserve legacy behavior. For v2, store the original submission and status in Logs, link event rows by log ID, and return `{success, logId, message, events}` only reporting success after persistence. Reuse stored results for completed IDs. Distinguish parse failures from write failures. Keep one-event extraction until 1B.
5. Update Android to decode v2, show the server message with parsed category and event time, retain text on failure and reject malformed or mismatched replies even on HTTP 200. Stop logging response bodies. Keep parsing server-side; remove the unused Android parser and SDK after checking references.

## Acceptance and rollout

Test both client versions with synthetic requests, including midnight, a delayed retry, a parse error and an HTTP 200 error body. Verify one stored event per successful ID and distinct logging and event times. Build and test Android. Release the backward-compatible backend first with owner approval, then Android. Keep the old client usable and retain the previous deployment version for rollback. No live test entries or dashboard work.
