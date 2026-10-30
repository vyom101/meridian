# Company postings and reviewed campus changes

Company representatives can create and edit direct job postings in **Manage company postings**. A public HTTPS application link and a real job description are required. The editor allows one company-authored posting per application link, so use a distinct role-specific link for each opening. A new posting starts closed; choosing **Open to applications** makes it available in the student job catalog. Closing it removes the company-authored opening from the catalog while retaining existing applications. Only the company's own authored postings can be edited; campus drives remain under the TPO's control. Repeated create requests use a stable request ID, and stale edits must be refreshed before saving.

When a newly imported feed listing has the same application URL and the employer's assigned domain, or its application URL is hosted by that employer, the company-authored posting takes precedence. An older feed record that has not been linked to the assigned company is kept separate: automatically transferring it could expose another employer's applicants. Such an older independently open listing can still appear in the catalog after the company closes its own posting. Feed identities with conflicting company domains are also kept separate.

A feed refresh cannot transfer an existing job and its applicants to a different company merely because a later source reports a domain. Company accounts assigned to a domainless record can still manage their own authored postings, but cannot view applicants to unverified feed jobs grouped under that record until the employer identity is established.

The TPO or a company representative can ask the dashboard assistant to prepare a campus change. The assistant matches saved company, drive and college names locally; the workspace's relationship records and contacts are not sent to an external AI provider. It supports explicit commands, including:

- `Close the Graduate Engineer drive for Acme`
- `Reopen the Graduate Engineer drive for Acme`
- `Mark Acme relationship contacted; note: We spoke to the recruiter on Monday.`
- `Add a note to the Acme relationship; note: The recruiter asked for a follow-up.`
- `Create an outreach relationship for Acme`
- `Clear the contact from the Acme relationship`
- `Create a drive for Acme; title: Graduate Engineer; description: Build TypeScript services with the engineering team.; source note: Supplied by the employer; application url: https://careers.acme.com/jobs/graduate`
- `Set the Graduate Engineer drive deadline to 2030-11-20T12:30:00Z`

Use an exact saved target and semicolon-separated `field: value` details for drive creation and field edits. Dates must use ISO 8601 with a time zone. The interpreter does not infer missing details. Existing campus forms remain available for other wording or complex edits. The normal TPO-only drive permissions, step-by-step relationship transitions, real milestone notes and optimistic concurrency checks continue to apply.

The assistant shows the target and every changed value before saving. Confirming sends a short-lived signed proposal to the server; it is bound to the signed-in account and current college or company, expires after 15 minutes, and is rejected if the record changed. Retrying a confirmed drive creation does not create a second drive. Discarding or closing the review makes no changes. Recording an outreach stage does not send an email or any other message.

The final bug audit reproduced and corrected status words inside drive titles, milestone words inside company names, contact-removal wording inside notes and negated milestones being interpreted as affirmative changes. Status and contact clearing now require explicit command wording; a note remains note text. Ambiguous or negated operations ask for clearer details.

Candidate matching and placement insights now invalidate displayed reports on every successful dashboard reload, including access, application, profile and campus-criteria changes. Old in-flight results cannot restore a report from an earlier dashboard revision. Failed insights refreshes hide the previous report. Matching filters remain selected so users can rerun them against the latest authorized data.

The 27 October release is live on the canonical Placement hostname. Verification passed 118 files / 1,146 tests, TypeScript, lint, local and hosted production builds, a synthetic-only Linux embedding check, deployed-source matching and unsigned hosted authorization checks. No real signed-in TPO/company walkthrough or employer submission was performed. Detailed engineering evidence is recorded in the implementation plan.
