# Connect real accounts and applications

The application uses Google sign-in, PostgreSQL and source-attributed job discovery. Normal use has no fictional-account fallback. Students start with an empty account; placement-team and company access requires an administrator invitation.

## Configure the server

Use Node.js 22.13–22.x and install the pinned packages with `npm ci`. For a new installation, copy `.env.example` to `.env.local`. If `.env.local` already exists, add missing settings without overwriting its configured credentials:

When changing dependencies, validate the resulting lockfile with npm 10.9.4, which matches the hosted clean-install validator. The tested npm 11.6.1 resolver omitted direct optional runtime entries even though it reported success; an ordinary local dry run did not detect that incompatibility. Regenerating with `npx --yes npm@10.9.4 install --package-lock-only --ignore-scripts` restored those entries without changing existing package versions. Do not bypass the hosted `npm ci` check with a non-deterministic install.

- `APP_URL`: the exact application origin. Use the same hostname throughout local development, for example `http://127.0.0.1:3000`. Hosted deployments require HTTPS.
- `DATABASE_URL`: PostgreSQL with pgvector. Neon, Supabase PostgreSQL or the included local Docker Compose service can be used. Preserve your provider's TLS settings.
- `DASHBOARD_SESSION_SECRET`: a cryptographically random secret of at least 32 bytes. Generate one locally, keep it server-only and do not commit `.env.local`.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: a Google web OAuth client.
- `JOOBLE_API_KEY`: an India-issued search key for the India endpoint, when Jooble discovery is used. Set `JOOBLE_API_COUNTRY=in` (default); `us` uses the separate US endpoint and requires a US-issued key. Country settings apply to the dashboard and combined Scout, including country-specific query caches. A US key does not unlock Mumbai/India listings.
- `SERPAPI_API_KEY`: optional Google Jobs fallback provider.
- `AI_PROVIDER=deepseek` and `DEEPSEEK_API_KEY`: the example configuration uses DeepSeek for CV generation, Scout, dashboard assistance and Gmail tracking (`AI_TRACKER_PROVIDER=deepseek`). Profile import uses `AI_IMPORT_PROVIDER=groq` and `GROQ_API_KEY`; voice transcription also uses Groq. Configure the credentials privately. No automatic paid fallback or provider switch runs on unavailable quota. See [AI provider setup](ai-providers.md). OpenAI requires explicitly selecting `AI_PROVIDER=openai` with its own key.
- `SCOUT_SEARCH_PROVIDER=deepseek`: server-only Search/Fetch for company, contact and alumni discovery. Serper and Firecrawl remain explicit alternatives with their respective keys. `SERPER_API_KEY` is separate from `SERPAPI_API_KEY` for Google Jobs. See [Search providers](search-providers.md). Job feeds and Jooble do not supply missing contact facts automatically.
- `GITHUB_TOKEN`: a server-only GitHub fine-grained token limited to public repositories. Anonymous API access shares the hosting IP's small hourly allowance. Never put this token in a `NEXT_PUBLIC_` variable or frontend code.

Public employer feeds remain available without aggregator keys. `JOB_FEEDS_JSON` can configure supported employer boards. A configured source is a source to search, not a promise of matching openings in a particular city. Results keep provider attribution and original links. Search results from an aggregator do not constitute a complete employer catalog and must not be used to close unrelated jobs.

Resume generation reuses the student's saved, schema-validated GitHub repository evidence for up to 24 hours, including across different target roles. The cached set remains the bounded selection from its last successful fetch; the model selects relevant projects from that set. Cached URLs must belong to the student's current GitHub username. Expired, future-dated, malformed or mismatched evidence requires a fresh fetch. A GitHub rate-limit failure displays its retry interval when available and does not trigger automatic retries. Without a valid cache, wait for the reset or configure the token; unavailable GitHub data is never replaced with invented projects. See [GitHub's request limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

Jooble keys are country-specific: register India access at [Jooble India API](https://in.jooble.org/api/about). See [Jooble's regional-key instructions](https://help.jooble.org/en/support/solutions/articles/60000922689-how-to-connect-to-the-jooble-rest-api-after-receiving-the-key). SerpApi's provider contract is documented at [Google Jobs API](https://serpapi.com/google-jobs-api).

Jooble search requests one page of at most 20 results, commits discovered jobs/companies before returning, and reuses successful query caches for 15 minutes. Its signed 64-bit job IDs are read from the original JSON number text and stored as strings to avoid JavaScript rounding and collisions. Access-denied and quota failures are shown explicitly without exposing the API key or automatically retrying. The current [Jooble API documentation](https://help.jooble.org/en/support/solutions/articles/60001448238) states a 500-request lifetime limit for a free key; this app adds no LLM call to ordinary job search. Student-friendly eligibility filters can hide experienced roles; select All levels to review the broader saved catalog.

## Set up Google sign-in

Create a Google Cloud OAuth web client and configure its consent screen. Register this exact authorized redirect URI:

```text
<APP_URL>/api/auth/callback
```

For the local origin above, that is `http://127.0.0.1:3000/api/auth/callback`. Add test users while the Google app is in testing. Configure the production domain and publishing settings before inviting other users. Follow [Google's OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect).

Signing in requests only identity/profile/email scopes. The student dashboard implements a separate read-only Gmail connection, polling and disconnect flow. Enable the Gmail API in the same Google project, allow test users, then grant consent. Pub/Sub watch setup is optional. See [Gmail tracking](gmail-tracking.md) for the genuine-email proof and background delivery options.

The public privacy policy is served at `<APP_URL>/privacy` and linked from the homepage, sign-in page and Gmail connection panel. Review its operator contact, provider disclosures and retention practices before using this repository for another installation. Configure the homepage and privacy-policy URLs on Google Auth Platform's Branding page, then use the Audience page to publish the external OAuth app to Production. Publishing status is separate from Google's restricted-scope verification; follow [Google's verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) before broader public distribution.

Gmail refresh tokens issued while an external OAuth app is in Testing expire after seven days. Moving to Production removes that testing-specific condition, but an already expired grant still needs fresh student consent. Other Google revocation/expiration conditions can still apply. See [Gmail authorization recovery](gmail-oauth-recovery.md).

## Initialize PostgreSQL

For the included local service, start Docker Desktop and run:

```sh
docker compose up -d postgres
npm run db:migrate
```

For a hosted database, set its URL and run only the migration command. If the runtime URL is pooled, use `MIGRATION_DATABASE_URL` for the provider's direct migration connection.

Semantic candidate matching uses the bundled local CPU embedding runtime, without another API key. Apply migration `0009_candidate_embedding_metadata` before releasing it. The model downloads fixed public assets on a cold instance and reuses fingerprinted vectors in PostgreSQL. Run `npm run embeddings:check` for a synthetic-only inference check. Model initialization needs outbound access to the pinned public Hugging Face assets and a writable temporary directory. Vercel's install command sets `ONNXRUNTIME_NODE_INSTALL=skip` to retain the packaged CPU runtime and skip the unused Linux CUDA/TensorRT downloads. See [matching and intelligence](candidate-matching-placement-intelligence.md) for scope, limits, privacy and hosting-cost details.

Do not run `db:seed` against a real-user database. It creates fictional fixtures for development/tests. Use a separate empty database for launch. Apply all checked-in migrations, including the private workspace/history/resume-version tables and stable stage sequence. Migrations preserve the six public placement tables and add operational metadata. The CGPA column supports a full 10.00 value. PDF export requires the bundled `public/fonts/resume` files; the build traces these into the PDF route.

Check configuration without printing secrets:

```sh
npm run setup:check
npm run setup:check:db
```

## First-use verification

1. Open `/signin` and continue with Google. Use your own account; a new identity becomes a student.
2. Complete `/onboarding`. Enter real education/experience/skills and your own public GitHub username. College sharing is off until explicitly selected.
3. Search jobs by role and location. Newly fetched companies/jobs must be committed before results are shown. API errors are shown honestly rather than replaced with synthetic openings.
4. Save a role. Open the original employer application and complete it there. Explicitly set Applied after submission; opening a URL does not submit or change its stage.
5. Add an application from another source by pasting its description. Edit its stage, reload, and confirm the saved record persists.
6. Open an application's workspace. Save notes, a deadline, interview timezone and a private contact; reload and confirm persistence. Stage updates should append once to its history.
7. Generate an evidence-based resume for that role. Open the editor, modify prose, review findings and acknowledge accurate flagged wording. Save a version, export its PDF, and explicitly record the submitted version after applying. Save another version and confirm the submitted selection and earlier PDF remain unchanged.
8. Sign out, then verify that private dashboard routes and mutation endpoints require sign-in. Use another real account to verify that it cannot edit the first account's records, read its private workspace or download its resume versions.

## Placement-team and company accounts

An administrator with trusted database access issues an email-bound, expiring invitation using `scripts/invite.ts`. The invited user must sign in with that Google email address. No public signup field grants a privileged role or company membership. Run the invite script with `--help` for its supported arguments. Treat the generated link as a secret and send it only to its intended recipient; the app does not send invitations automatically.

A placement officer sees only students from their assigned college who opted into sharing. Companies see submitted applicants to their assigned company's roles; saved shortlists, private CV payloads and email contents stay excluded from those views.

## Deployment boundary

The hosted application uses Vercel and a separate Neon database. A new installation needs its own database, environment configuration and Google callback registration. The app does not create Google projects, purchase API plans or enable paid billing. Provider credentials remain server-side. Verify Google consent and provider quotas on the deployed origin before accepting real users.

The existing local-browser policy refusal prevented automated screenshots. Do not interpret source tests or a successful build as rendered visual approval. The new sign-in/profile/job/application controls need browser checks on desktop and mobile before launch.
