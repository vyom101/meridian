# AI review of flagged Gmail emails

Students can now use **Ask AI to review** on an individual inbox activity item, or **Review up to three flagged emails** above the activity list. The disclosure explains that clicking sends the selected email's sender, subject and text and relevant saved application names to the existing tracker AI provider. It does not send attachments, profiles, CVs, GitHub data or other students' records.

The separate **Review applications** link jumps to **Your applications** higher on the same dashboard. It now uses a native `#applications` anchor, preserving current query settings and browser fragment behavior instead of triggering a client route navigation. A regression test connects its destination to the actual rendered application tracker. **Open application** still opens the specific matched application workspace; **Ask AI to review** runs the AI assessment.

## Giving the requested input

Each flagged item now has **Resolve email**, which expands an inline form. Choose **Hiring announcement** or **Not an application update** to finish reviewing without changing a stage. For a personal application email, choose **My application**, select an already saved company/role, and either keep the current stage or explicitly confirm a stage you verified. An optional clarification is limited to 500 characters. Confirm the choice and click **Save review**.

The item becomes **Reviewed by you · Review complete**, preserving its explanation and optional note. It no longer offers another AI retry or asks for input. Human resolution uses no Gmail read or model request, works with an existing saved receipt after disconnect, and never creates a new application. If a role is missing, the form points to Your applications so the student can save it first.

The student-only same-origin `POST /api/integrations/gmail/resolve` route binds the choice to an owned receipt. Application ownership, active account checks, explicit confirmation, a mailbox-worker guard, conversation conflict checks and stage/timestamp comparison protect the save. Confirmed stage changes reuse the existing manual workspace mutation, including campus eligibility and human-sourced history, in the same transaction as the receipt. Replays do not create duplicate stage history. A newer existing conversation link is retained. Failed receipt or history writes roll back the stage update; failed requests retain the form draft.

Verification: **19 relevant Gmail/tracker/workspace test files / 218 tests**, route type generation, TypeScript and full-project lint passed. Tests cover announcement resolution, owned role linkage, keeping a stage, explicit manual stage/history, replays, disconnected review, foreign records, stale selections, conversation conflicts, campus eligibility, active workers, history/receipt rollback, endpoint scope and accessible form controls. No private app page, real inbox or hosted runtime log was accessed. Deployment `dpl_6w3ikx7KLJrre91YtWWBCci5VpZ1` is Ready, the canonical alias points to it, and all **442 source/configuration identities** match the tested version. Immutable URL: `https://placement-student-demo-9jfoj2lq1-jasondsouza27s-projects.vercel.app`. No real review item was resolved during testing.

## How it works

1. The student-only, same-origin `POST /api/integrations/gmail/review` route validates an explicit consent flag and one to three distinct message references. No student ID or arbitrary Gmail query is accepted from the browser.
2. A short transaction checks every reference against that student's existing `needs_review` receipts, verifies the connected account, shares the normal persistent Gmail throttle, and claims the same mailbox lease used by polling/push. Resolved messages cannot be repeatedly classified. This action may explicitly revisit a known flagged receipt after reconnecting; it never searches earlier mailbox history or changes the future-only history cursor.
3. The service fetches only those messages from the matching Gmail account. It checks their original ID, thread and received timestamp against the receipt. Missing, unreadable or mismatched messages remain flagged. Sent, draft, spam and trashed messages are excluded from classification.
4. A LangGraph workflow runs one structured LangChain decision per readable message using the existing tracker model. Groq remains the default; existing purpose-specific provider configuration is respected. The payload is bounded to 10,000 body characters, 500-character subject/from fields, and at most 12 relevant saved application references. Company/role strings are bounded; no additional model request is needed for the save tool.
5. The server checks literal company, role, stage and personal-candidacy quotations. A missing role can use an existing unique application-to-thread link. A company-only match cannot invent a role. Quoted earlier correspondence and a generic hiring announcement do not establish a new personal stage. Unknown/duplicate application choices remain flagged.
6. A bound LangChain tool replaces the existing receipt and updates the same student's already saved application and stage history atomically. It never creates a job or application during review. Receipt references and original message time are preserved. Older, regressive and terminal-stage updates retain the current application stage. A failed history write rolls the whole review update back.

The UI distinguishes a saved update, an unchanged application, unrelated mail, and **AI reviewed · Needs your input**. Explanations use fixed server-generated wording; unsupported model claims and full email contents are not persisted. If an AI/provider error occurs after an earlier item saved, the UI refreshes persisted activity and leaves later items available for retry. Review does not automatically repeat every minute.

## Cost controls

No new API key, dependency, paid embedding service, migration or scheduler is required. Each click reads at most three known flagged messages and makes at most one model call for each readable item. The same persistent cooldown prevents repeated immediate requests. Existing provider quotas and pricing still apply; this is not a guarantee of unlimited free usage.

## Verification

- Tests first reproduced the missing review workflow and endpoint, then exercised the real LangGraph and PostgreSQL transactions over synthetic messages.
- **15 Gmail/tracker test files, 170 tests passed**, including tenant/account isolation, explicit consent, selected-message limits, original timestamps, unique thread context, announcements, unsupported quotations, quoted history, provider outages, disconnect fencing, transaction rollback, deduplication and mixed batches.
- TypeScript and full-project ESLint passed.
- Real inbox contents, authenticated app pages and hosted runtime logs were not accessed during development or verification. No messages or invitations were sent.
- Hosted release `dpl_GqGxdNtqEvVJf2AUhz7jTXanRtg8` is Ready. The canonical app alias resolves to it and all **436 source/configuration identities** match the tested snapshot. Immutable URL: `https://placement-student-demo-7fufjr5a6-jasondsouza27s-projects.vercel.app`. Release checks used deployment/source metadata only.
