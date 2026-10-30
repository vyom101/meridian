# Gmail review notices — 28 October 2026

The reported inbox activity showed the same “An email needs a manual application check” text repeatedly. The tracker used `needs_review` for several different conditions but saved a null notification. The connection endpoint omitted the existing conversation reference; the component rendered a generic fallback and had no review action unless an application was already linked.

The repair records specific safe explanations in the existing receipt notification field. Incomplete classifications and permanent message-read failures carry a bounded reason category into persistence. Role matching distinguishes no match, ambiguous roles/applications and a conversation identity conflict. Review receipts never advance a stage; ignored messages remain ignored and successful stage updates keep their existing history and replay protection.

The student-only status projection now includes the saved thread reference. A small shared activity component gives Gmail and application-tracker actions, distinguishes legacy blank explanations, and labels the displayed processing time “Checked.” Mailbox values are query-encoded inside a fixed Gmail origin; invalid conversation references fall back to the inbox. Content remains escaped by React.

Older blank receipts are not rewritten: their missing reason cannot be inferred from the screenshot. No real Gmail message was fetched or classified while developing this fix. No historical rescan, production test fixture or schema migration is required.

## Verification

- RED: expected failures reproduced null unknown/ambiguous-role explanations, the discarded incomplete-classification reason, missing permanent-read reasons, missing thread projection, and missing activity component/actions.
- GREEN: five focused files / 58 tests passed, covering scoped persistence, duplicate receipts, no stage changes on review, invalid reason input, account isolation, safe links, legacy UI and successful application links.
- Final full suite passed **119 files / 1,151 tests** in 343.36 seconds. Fresh TypeScript, ESLint and the local production build passed. All 424 frozen source/configuration hashes were unchanged before deployment and match the deployed source.
- Production deployment `dpl_2CpGbU2yNbJjFTRAqFfN675Yk32G` is Ready. The canonical `placement-student-demo-jasondsouza27s-projects.vercel.app` alias resolves to its immutable URL `placement-student-demo-ak5p06pfw-jasondsouza27s-projects.vercel.app`. The CLI also reports the shorter project production alias; the configured canonical URL remains valid.
- No signed-in app page or real mailbox was accessed. Optional hosted-log inspection was rejected by automatic approval review because logs could contain private email/application data; no alternate log reader or retry was used. Ready deployment metadata, canonical resolution, frozen source hashes and isolated checks supply the release evidence. A real-email/browser walkthrough is not claimed.
