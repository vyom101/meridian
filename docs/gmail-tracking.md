# Read-only Gmail application tracking

Google sign-in and Gmail connection are separate. Signing in requests only identity scopes. The student dashboard's **Your inbox, keeping up** panel starts a distinct read-only Gmail consent flow and binds it to the current student and sign-in session. Both flows use the existing registered `<APP_URL>/api/auth/callback` URI.

If Google expires or revokes Gmail permission, automatic checks pause and **Reconnect Gmail** renews consent while preserving the pending history cursor. Do not disconnect simply to renew authorization. See [authorization recovery and Google's seven-day testing limit](gmail-oauth-recovery.md). Expired Gmail history still requires the separate explicit resynchronization flow described below.

## Google setup

Use the same Google Cloud project that owns the web OAuth client configured on the app.

1. Enable the **Gmail API** in APIs & Services → Library.
2. In **Google Auth Platform → Audience**, keep the private demo in Testing and add each consenting Gmail tester under **Test users**. The “app has not completed verification / approved test users only” error means that account has not been allowed for this testing setup.
3. Under **Data Access**, include `https://www.googleapis.com/auth/gmail.readonly`. The app requests that scope plus `openid email`, with offline access and explicit consent. It needs an encrypted refresh token to check future mail.
4. Under **Clients**, keep the existing local redirect URI and add the hosted app's exact HTTPS callback URI after its hostname is confirmed. `localhost` and `127.0.0.1` are different origins.

This testing configuration is suitable for invited reviewers. A broad public release requesting Gmail's restricted read-only scope needs Google's applicable verification process. Do not describe the public service as Gmail-verified before that process completes.

Official references: [OAuth consent and test users](https://developers.google.com/workspace/guides/configure-oauth-consent), [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes), [web OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [Gmail profile/history cursor](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile).

## Server settings and behavior

`GMAIL_TOKEN_ENCRYPTION_KEY` is a base64-encoded 32-byte key. Preserve it across restarts; changing it invalidates encrypted connections. `.env.local` has a locally generated key; the hosted demo uses a separate key. No key is exposed to a browser or stored in a resume.

The Gmail panel checks once per minute while the dashboard is visible. **Check new email** uses the same persistent throttle. `npm run gmail:sync` performs one scheduler pass; `npm run gmail:worker` runs local checks every minute. Both call the running app's scheduler endpoint using a private `CRON_SECRET` from the environment and print counts only. Hosted schedulers can call `GET /api/cron/gmail` with `Authorization: Bearer <CRON_SECRET>`. No recurring hosted schedule is implied merely by deploying the route.

For immediate background delivery, configure the existing authenticated Google Pub/Sub push endpoint `/api/agents/tracker` using all four settings below, together with the hosted HTTPS `APP_URL`:

| Setting | Expected shape |
| --- | --- |
| `GMAIL_PUBSUB_TOPIC` | `projects/PROJECT/topics/TOPIC` |
| `GMAIL_PUBSUB_SUBSCRIPTION` | `projects/PROJECT/subscriptions/SUBSCRIPTION`, in the same project as the topic |
| `GMAIL_PUBSUB_AUDIENCE` | Exactly `https://YOUR-HOST/api/agents/tracker`, without query parameters |
| `GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL` | The dedicated push-authentication service account ending in `.iam.gserviceaccount.com` |

Allow Gmail's publisher on the topic, use the same Google Cloud project as required by Gmail, and grant only the required topic/subscription permissions. This check validates setting shapes, not resource existence or IAM grants. The application attempts a watch only when the complete push configuration passes these checks. Partial configuration or a failed watch retains polling and displays a safe warning. Scheduled/dashboard checks renew configured watches when less than 24 hours remain.

Run `npm run setup:check` for missing/invalid setting names, or `npm run demo:check` for a configuration-only JSON report. Neither command reads mail or contacts Google/Groq. `CRON_SECRET` must contain at least 32 UTF-8 bytes for the existing scheduler authentication; its presence does not create or verify a recurring schedule. No scheduler or Pub/Sub resources are provisioned by these diagnostics.

The panel distinguishes a **registered background connection** from **verified delivery**. A future watch expiry establishes only that a watch was registered. An expired watch needs renewal; dashboard checks continue while the page is open. To claim working push delivery, separately observe an authenticated notification reaching the handler, a successful history check, and the expected persisted result. A polling receipt cannot establish that Pub/Sub delivered it.

The integration starts from the current mailbox history when first connected; it does not silently read the historical inbox. Reconnecting preserves pending history. Expired history requires disconnecting and explicitly reconnecting to a new future-only baseline. The panel explains that older unprocessed mail needs manual review.

Classifier failures are separate from Gmail connection failures. The model and saved status preserve safe `TRACKER_RATE_LIMITED`, `TRACKER_AUTH_FAILED`, `TRACKER_INPUT_TOO_LARGE`, `TRACKER_INVALID_OUTPUT` and generic incomplete/refused/unavailable categories. Raw provider responses and rejected generations are excluded. A failed classification leaves the message pending and the saved cursor intact; the agent does not fabricate a stage or silently discard it. Earlier successfully receipted messages remain deduplicated. A manual diagnostic invocation does not retry automatically or enable a paid fallback.

An otherwise valid classification that fails the explicit email-evidence check is handled separately: it is durably recorded as **Needs review**, without a stage update or unverified company/role claims. The same bounded batch can then process later emails. Only `UNSUPPORTED_CLASSIFICATION` receives this treatment; provider errors, invalid structured output, lease/authorization failures and database write failures still abort with the saved position retained. The cursor advances only after the batch's receipts have saved. A replay skips the reviewed email, avoiding a repeated evidence rejection and repeated model calls. This error does not require a new Gmail connection. Older generic warnings clear after a successful ordinary check.

### Normal progress during catch-up

The dashboard distinguishes **Catching up**, **a check already running**, and **waiting for Google history** from an actual failure. Dashboard sync requests return HTTP 200 with fresh status/activity and `syncPending: true` for these three waiting conditions. That lets already saved application changes and review notices appear while more work remains. The internal scheduler and push paths retain their retry behavior; the batch size, saved cursor, lease, consent scope and polling throttle are unchanged.

Keep the dashboard visible for its existing one-minute automatic checks. A manual request inside the throttle interval says that a recent check is still within the waiting interval; it does not claim a new completed check. The header labels its saved timestamp **Last completed check**, because a partially processed batch is not a fully completed history scan. Actual provider/connection failures remain error responses and error notices. No extra classifications, automatic history reset or migration are introduced by this presentation/API correction.

Messages outside Inbox, sent items, drafts, spam and trash are not sent to the classifier. The API excludes attachments and does not follow email links. Email text is passed to the configured AI provider for classification and is not persisted as a full message. The database stores a Gmail reference, processing receipt, safe notification and matched application stage/history only. Matching requires the saved company/role or an unambiguous known job; ambiguous mail is marked for review, without inventing a job description.

### Reviewing inbox activity

**Needs review** means that this email did not automatically change an application stage. Future receipts retain a short explanation: a missing company/role/stage, incomplete evidence, unreadable/oversized email text, no matching role, multiple matching roles/applications, or a conflict with the application already linked to the conversation. These explanations use bounded internal categories and the already evidence-checked role/company; raw provider errors and email bodies are not persisted.

The activity panel includes **Open Gmail** and **Review applications**, or **Open application** when a saved application is linked. Gmail navigation uses the connected account and the saved hexadecimal conversation reference where available; an absent/invalid reference falls back to the inbox. Gmail's own account state or message availability can still require finding the email manually. The date is labelled **Checked**, since it is the processing time, not necessarily the email's arrival time. Any stage edited by the student remains a manual update in application history.

Older receipts with a blank notification cannot establish why the original check needed review. They explicitly say the reason was not recorded and retain navigation actions. This UI repair does not reread historical mail, rerun its classification, or silently turn a review notice into an automatic stage update. It adds no model request, Gmail API call or migration. The normal future-only connection, per-student status scope and deduplication remain in force.

Encrypted refresh tokens are bound to the student ID. A signed session-bound consent generation prevents old callbacks from undoing a disconnect. Disabled accounts cannot connect or receive push-stage updates. Disconnect removes the refresh token and active mailbox/lease while preserving existing application history. The user can separately remove the OAuth grant in their Google account.

## Demonstrate one genuine email

1. Sign in as the real student. Save the real employer/role and its actual job description. Note the current application stage.
2. Open the Gmail panel, read the consent description and connect that same Google account. Confirm that the panel shows the actual connected mailbox.
3. Receive a genuine new recruitment email for that saved company and role after connection: for example, an assessment invitation or interview schedule. Existing historical mail is outside this future-only demonstration.
4. Keep the dashboard open for its next automatic check, run the authorized worker, or use configured Pub/Sub delivery. A manual **Check new email** is useful for diagnosis, but an automatic-check demonstration should identify which automatic mechanism was used.
5. Open the matching application. Confirm the new stage and a Gmail-sourced stage-history entry with the email time/reference. Record the application ID, receipt ID, previous/new stage and sync time without exposing the email body or OAuth tokens.
6. Trigger another check. Confirm that it does not duplicate the stage event. Disconnect and confirm that tracking stops.

Do not manufacture an email or use a synthetic webhook payload and describe it as a real recruitment-email demonstration. Until a consented genuine message is observed in the provider and saved history, this proof remains pending.

The proMX campus announcement supplied during preparation has a 27 August 2026 registration deadline. Its role and the student's confirmed participation can establish a private application record, but an announcement alone does not establish a new assessment/interview/offer. Old round results before connection are outside the future-only scan. A student-confirmed manual Applied entry remains distinct from a Gmail-triggered stage event.
