# Gmail evidence rejection and stuck sync — 28 October 2026

The screenshot reported “The proposed stage update is not supported by the email evidence” and an old last-checked timestamp. The evidence validator correctly throws `UNSUPPORTED_CLASSIFICATION` before calling the stage tool. The sync loop previously treated that message-local rejection as a whole-batch failure, leaving the history cursor unchanged and retrying the same message. The stored failure category was also reduced to a generic Gmail warning that suggested reconnecting.

The sync loop now catches only this explicit evidence rejection and writes an ordinary, scoped review receipt containing the actual message/thread references and received time. The explanation states that the suggested identity/stage could not be verified; it does not retain the ungrounded claims or mail contents. That message cannot update an application. Once the receipt saves, later messages can continue and the existing batch/cursor/replay rules apply. No evidence-validation or stage-matching rule has been weakened.

Provider/rate-limit failures, invalid structured output, authorization/lease errors and failed review writes still leave work pending. The two known classification error categories are preserved as safe status codes and described as classification/evidence issues. No reconnect, cursor reset, migration, historical-mail scan or extra model call is added.

## Verification

- A real LangGraph service plus isolated PostgreSQL/pgvector reproduced the failure on a synthetic unsupported prediction followed by a supported interview email.
- The regression now records the first as review, saves only the second email's stage event, advances once, and makes no additional classification calls on replay.
- Separate cases preserve pending history for provider errors, invalid output and tool-authorization failures. A deliberately rejected review-receipt insert verifies that no work is skipped when persistence fails.
- Initial RED run: three failures reproduced the stuck batch and misleading stored/displayed categories. Corrected targeted run: three files / 36 tests passed. The complete relevant Gmail/tracker suite passed **11 files / 125 tests**, including client parsing, polling, push, scheduling, consent, classification, persistence and UI activity checks. Fresh TypeScript and ESLint passed. All 425 frozen source/configuration hashes were unchanged before release and match the deployed snapshot. The prior 1,151-test full-app run is historical, not a new full-suite claim for this patch.
- Hosted deployment `dpl_GmLn9bHLpGBuseUREpk7FvnpTFZ4` completed its production build and reached Ready. Immutable URL: `https://placement-student-demo-fd11z0err-jasondsouza27s-projects.vercel.app`. Both the configured canonical alias and the shorter project alias resolve to the Ready release. Confirmation used deployment/source metadata only; no hosted-log access was attempted.

No real mailbox, protected app page or hosted logs were accessed. The user can validate the live behavior with the existing **Check new email** action after release; a genuine-email stage demonstration is separate from these synthetic checks.
