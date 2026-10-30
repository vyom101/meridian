# Gmail authorization recovery

Gmail authorization is separate from Placement sign-in. Google can expire or revoke the refresh token even while the student's Placement session still works. A rejected Gmail grant does not mean the saved applications or account are lost.

## Recovery behavior

- Google's OAuth token endpoint returns HTTP 400 with `error: invalid_grant` for an expired or revoked refresh grant. Placement maps that stable code to `GMAIL_AUTH_EXPIRED`, without displaying or storing Google's private diagnostic text.
- The linked mailbox remains saved, but its automatic checks pause. The UI shows a renewal notice and a consent-gated **Reconnect Gmail** action instead of claiming checks continue every minute.
- Dashboard failures retain their typed error code so the reconnect action appears immediately after a rejected check. Reloading the page also reads the persisted recovery state.
- The background polling selector and mailbox credential readers exclude grants that need new consent. Stale push workers also reject such a mailbox before another Google request. Transient provider and AI errors retain their existing retry/review behavior.
- Reconnect through the provided action using the same signed-in Google account. Fresh consent replaces the encrypted refresh token and clears the paused state, while preserving the existing pending history cursor, earlier receipts and applications.
- Expired Gmail **history** is a different condition. If Google no longer retains the saved history range, the existing explicit future-only resynchronization flow still applies. Renewing authorization does not pretend that expired history can be recovered.

No migration, token deletion, cursor reset, provider change or automatic AI request is needed to present the recovery action.

## Avoiding the seven-day testing limit

Google documents that an external OAuth app with publishing status **Testing** receives refresh tokens that expire in seven days when it requests Gmail scope. The identity-only exception does not cover `gmail.readonly`. See [Google's refresh-token expiration documentation](https://developers.google.com/identity/protocols/oauth2#expiration).

For a production installation, complete the OAuth app's branding/homepage/privacy information and follow Google's production and restricted-scope verification requirements. Publishing status is configured in the Google Auth Platform console; a code deployment does not change it. Review the exact audience and data-handling disclosures before publishing. Production mode removes this testing-specific seven-day condition, but does not prevent a person or administrator from revoking access, or other documented Google expiration conditions.

An already expired grant cannot be repaired by retrying, changing Placement roles or extending a local expiry value. The student must grant fresh Google consent. Reconnect after the intended OAuth publishing configuration is ready so the replacement grant uses that configuration.

## Verification

Regression coverage exercises the actual HTTP 400 response, the saved paused state, the consent form, and a complete synthetic PostgreSQL recovery: failed refresh, no repeated provider call, fresh consent, resume from the original cursor and successful history advancement. It preserves earlier receipts and another student's mailbox. Tests use synthetic credentials and controlled Google responses; they never read a real inbox or make an AI request.
