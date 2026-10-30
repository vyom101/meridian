# Demo diagnostics and evidence levels

Use these administrator commands from the project directory:

```sh
npm run demo:check
npm run demo:check:db
```

The first command checks configuration only and makes no network requests. It returns missing/invalid Gmail setting **names**, never values. It does not validate provider credentials, Google permissions, scheduler installation or real delivery. Use `npm run setup:check` for the broader account, job-provider and AI configuration summary.

Database access requires the explicit `--database` option (included in `demo:check:db`). The checker uses one dedicated PostgreSQL connection, a repeatable-read, read-only transaction, and a 10-second statement timeout. It checks required relations before collecting one aggregate snapshot. Missing migrations, connection/permission problems and invalid results fail safely with a nonzero exit code. It applies no migrations and starts no workers.

Only aggregate numbers leave the database. The checker does not select email addresses, names, college labels, tokens, message text, source excerpts, application notes, profile JSON, CVs or invitation links. It makes no Gmail, job-search, Scout or model requests. Keep the output administrator-only: even small aggregate counts describe the application's usage, and are not intended as a public analytics endpoint.

| Signal | Meaning and limit |
| --- | --- |
| `studentAccounts`, `tpoAccounts`, `companyAccounts` | Enabled accounts with a Google subject; companies must also have a company binding. Prepared invitations do not count. This does not prove that a role walkthrough occurred. |
| `completedStudentProfiles` | Enabled Google student accounts marked complete. It does not verify the truth or quality of profile contents. |
| `sharedStudentsWithoutExactTpoCollege` | Students who opted into sharing but have no enabled Google TPO account with an exactly matching college label. Review identity/setup manually; this may mean no TPO has signed in, not necessarily a spelling mismatch. The diagnostic never widens authorization through fuzzy matching. |
| `savedApplications`, `submittedApplications` | Applications belonging to enabled Google students, split by stored stage. Stored stages alone do not prove an employer received a submission. |
| `connectedMailboxes`, `mailboxesNeedingResync` | Student mailbox records backed by a stored token, and the subset flagged for a new future-only baseline. Token presence does not prove a valid provider grant. |
| `registeredPushWatches` | Connected push-mode mailboxes with a future watch expiry and no resync flag. Registration does not establish delivery or a configured subscription. |
| `gmailStageUpdates` | Gmail-sourced stage events joined to an `updated` receipt for the same student, application and exact `gmail:MESSAGE_ID` event key. Historical evidence remains after disconnect. It does not distinguish polling from push or establish that the message was genuine. |
| `activeBrowserDevices`, `browserCaptures` | Unexpired, unrevoked devices belonging to enabled students; historical captures linked to the same device owner and application owner. Capture counts remain after revocation. Real submission/replay proof is separate. |
| `campusDrives` | Drives created by an enabled Google TPO account with the same exact college label. Includes draft/closed drives. This does not establish a hiring partnership or a complete role handoff. |
| `campusRelationships` | Stored college-company relationship records, including uncontacted leads. It does not mean outreach was sent. |
| `publicJobSources` | Stored non-manual posting-source records, including closed or stale entries. Counts sources rather than distinct jobs; current availability must be rechecked normally. |
| `sourcedCompanies`, `sourcedContacts`, `sourcedAlumni` | Distinct lake entities with corresponding stored source evidence; company counts require company-level evidence. This does not prove exact size/policy/seniority filters or current employment. |

Every report deliberately returns `liveProofVerified: false`. A zero count reveals missing stored evidence; a positive count identifies evidence to inspect through the normal authorized workflow. Neither is a completion percentage.

For a genuine Gmail demonstration, wait for the student to identify the employer/role, obtain applicable consent, then follow [Gmail tracking](gmail-tracking.md). Use the first-use verification in [Production setup](production-setup.md) to test each authorized workflow. Do not manufacture production users, emails, submissions, campus relationships or student feedback to increase counts.
