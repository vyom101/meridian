# Gmail catch-up shown as an error — 28 October 2026

The text “Gmail has more updates to check” covered three different expected control states: `GMAIL_BATCH_PENDING`, `GMAIL_BUSY` and `GMAIL_HISTORY_PENDING`. The sync correctly retained durable receipts and continued across bounded checks, but the dashboard endpoint returned HTTP 409, so the client treated ordinary progress as a failed request. It also did not receive the latest saved activity on that response. A throttled manual request could display “check complete” despite starting no new work.

Only the dashboard HTTP adapter now converts those three known waiting conditions into a successful status response with `syncPending: true` and fresh per-student activity. The connection service, scheduler and Pub/Sub paths keep their existing retry and cursor behavior. Provider, authorization and other actual errors still fail normally. The UI uses a neutral blue progress notice, distinct text for the three conditions, an accurate throttling message and “Last completed check” for the timestamp. Automatic polling clears stale manual success text; a manual pending result does not duplicate the status banner.

## Verification

- RED reproduced HTTP 409 for the three expected progress categories and the missing progress presentation.
- Corrected focused run: two files / 23 tests passed, including fresh partial activity, genuine error responses and unchanged internal pending exceptions.
- Relevant suite: **12 files / 136 tests** passed. TypeScript and ESLint passed. All 427 source/configuration identities are frozen for release verification.
- No real inbox, protected app page, hosted logs, production fixture, new migration or provider call was used for diagnosis. The existing visibility guard and one-minute interval are unchanged; the user must keep the dashboard visible for client polling.

Hosted deployment `dpl_AAhwgAoLo1WNi2df4ihpYRTVBxYN` completed its production build and is Ready. Immutable URL: `https://placement-student-demo-r7huv0aeg-jasondsouza27s-projects.vercel.app`. The configured canonical alias resolves to it, and all **427 deployed source/configuration identities** match the tested snapshot. Verification used deployment/source metadata only; no private app or mailbox was accessed.
