# Meridian

A college placement platform that brings student applications, GitHub-backed resumes, alumni discovery, campus hiring and company recruiting into one workspace.

Meridian is a single Next.js application with separate **Student**, **Placement Officer (TPO)** and **Company** dashboards. A shared text and voice assistant runs account-scoped LangChain/LangGraph workflows, while PostgreSQL and pgvector store the application pipeline and a growing company, contact and alumni data lake.

This copy is prepared for a separate GitHub repository. It is not the original hosted demo. The upstream project remains [jasondsouza27/placement](https://github.com/jasondsouza27/placement), including its live site at [placement-student-demo-jasondsouza27s-projects.vercel.app](https://placement-student-demo-jasondsouza27s-projects.vercel.app). Use your own database, Google OAuth client and provider keys. Do not point this installation at that demo’s credentials or data.

> This repository contains application code, migrations, fictional development fixtures and configuration templates. Production credentials, user profiles, resumes, inbox data, invitation links and the hosted data-lake contents are not included. A new database starts empty unless you explicitly seed development fixtures.

## Contents

- [Features](#features)
- [The assistant](#the-assistant)
- [Phone layout and Android app](#phone-layout-and-android-app)
- [Architecture](#architecture)
- [Technology stack](#technology-stack)
- [Run locally](#run-locally)
- [Environment configuration](#environment-configuration)
- [Accounts and role access](#accounts-and-role-access)
- [AI workflows and token efficiency](#ai-workflows-and-token-efficiency)
- [Central data lake](#central-data-lake)
- [Gmail application tracking](#gmail-application-tracking)
- [Voice commands](#voice-commands)
- [Browser extension](#browser-extension)
- [Database and migrations](#database-and-migrations)
- [API overview](#api-overview)
- [Project structure](#project-structure)
- [Development commands](#development-commands)
- [Testing](#testing)
- [Deployment](#deployment)
- [Privacy and security](#privacy-and-security)
- [Troubleshooting](#troubleshooting)
- [Documentation](#documentation)

## Features

### Student workspace

- Sign in with Google and maintain education, experience, certifications, skills, CGPA and public GitHub/LinkedIn profiles.
- Optionally import a text-based PDF or DOCX CV into an editable onboarding draft. Importing does not save the profile automatically.
- Discover roles through Jooble, optional SerpApi Google Jobs results, configured public employer feeds and company-authored postings.
- Filter jobs by role, location, work policy and saved profile evidence.
- Track applications as **Saved**, **Applied**, **OA received**, **Interview scheduled**, **Offer received** or **Rejected**.
- Keep private notes, deadlines, contacts, stage history and a frozen job-description snapshot for each application.
- Save job preferences in plain words ("only remote or Bengaluru, no sales"). Cities, work style and dealbreakers shape the openings list, saved-job answers and the morning matches; roles that cross a dealbreaker are set aside with the reason shown.
- See **Today's brief** at the top of the dashboard: strong fits, upcoming stages and emails that need a decision, from the student's own saved records.
- Generate a tailored ATS-style CV from the student's own saved profile and public GitHub evidence. GitHub is optional: students without an account, or whose username isn't found, still get a CV built from their profile alone.
- After a CV is generated for a role, **I applied with this CV** (or **Save for later**) adds the role to the tracker with that exact CV attached, so a downloaded CV never leaves its application untracked.
- Review and edit resume drafts, maintain versions, export selectable-text PDFs and record which version was submitted.
- Discover alumni by college, company, employer type (for example banks, startups or fintech), location or seniority, with published contact links and source evidence.
- Find who to contact at a company or startup: published work emails first, otherwise individual LinkedIn profiles.
- Optionally connect Gmail for recruitment-event tracking, ask the AI to review flagged emails, or pair the browser extension to review and capture an application.
- Choose whether to share placement progress with the assigned college.

### Placement officer workspace

- View students from the assigned college who have opted into sharing.
- See **Your students**: one row per sharing student with CGPA, graduation year, applications, furthest stage, last activity and a status. Filters pick out students who need a check-in (no applications, only saved roles, no update in 14+ days, or not selected so far), those with offers and those with no applications; search by name or skill, sort by inactivity, CGPA or applications, open a row for skills and applications, and download the current view as a spreadsheet-safe CSV.
- Inspect current application funnels, relevant stage transitions, upcoming campus deadlines and stale application activity.
- Filter candidates by saved skills, CGPA and repository evidence.
- Rank authorized candidates against a saved role using local semantic embeddings alongside explicit skill evidence.
- Create and manage campus drives with descriptions, eligibility, deadlines and application instructions.
- Maintain college-company outreach relationships, notes, contacts and recorded milestones.
- Discover company leads and senior alumni through the shared data lake.
- Ask the assistant to prepare supported drive or relationship changes, review the exact proposal and confirm before it is saved.

### Company workspace

- Access only the company assigned through an administrator invitation.
- Create and edit company-authored direct job postings, then open or close them to applications.
- View submitted applicants to the company's own roles.
- Record the next step for an applicant: **Send assessment**, **Invite to interview**, **Make an offer** or **Not selected**, with an optional note (up to 300 characters). The student's application stage changes at once, the stage history records the company as the source, and for a week the student's brief leads with the news and the note. Only submitted applications to the company's own roles can be decided on; saving or applying stays the student's own action.
- See a recruiter brief: new applications this week, candidates waiting over a week for a decision, candidates at the interview stage, open company postings with no applicants yet and next steps with colleges.
- Filter and match candidates using their authorized skills and public repository evidence.
- View relevant campus drives and relationships with colleges.
- Ask a college for a campus drive: pick a college whose students or placement team use Meridian (marked when its placement team is on Meridian), describe the role and how to apply, and add eligibility, dates and a note. The request is saved as a draft drive for that college, so students don't see it, and the college–company relationship moves to "Role shared". The college's placement team sees "Requested by {company}" and can edit it, **Accept and open to students** or **Decline**; the recruiter sees it as waiting, open or declined. Asking twice for the same role while a request is waiting changes nothing.
- Prepare supported relationship updates through the same reviewed assistant flow.

Company access does not expose a student's private saved shortlist, inbox, application notes or private CV payload. Creating an outreach record does not send an email, and opening an employer application link does not submit an application.

## The assistant

Every dashboard has the same text and voice assistant at the top of the Overview.

- **A chat, not one-off commands.** Each question and answer stays in a thread of up to eight turns. Follow-ups such as "only hybrid", "Pune?", "more at that company" or "the second one" refine the previous answer. Earlier answers fold into "Show N results", and **New chat** starts over.
- **Live progress.** Answers stream over Server-Sent Events. While Scout searches, status lines show what it is checking, and a **Found so far** list shows each contact as soon as it is verified and saved. Only people who match the request (college, employer, sector, seniority and city) appear there; the final answer follows the same rules.
- **Fast paths.** Questions about saved records (stages, saved jobs, contacts) are answered from the dashboard's own data without a model call where possible. Job searches run their planned queries in parallel. A malformed model answer is retried once before an error is shown.
- **Only real changes refresh the page.** Read-only answers leave the dashboard as it is; answers that save records refresh the affected sections.

Answers that change records (campus drives, relationships) are shown as a proposal to review and confirm first. See [The AI workflows](#ai-workflows-and-token-efficiency) for the provider routing.

## Phone layout and Android app

The dashboards are built for phones as well as desktops. Below 850px wide:

- A bottom tab bar holds the role's first three sections (for a student: **Overview**, **Applications**, **Explore**) plus **Ask AI**. Each tab shows only its own sections instead of one long page; the remaining sections (for example **Resume studio** and **My network**) open from the ☰ menu. Links inside a section, such as "Explore roles" or "Review student progress", switch to the matching tab, and a reload reopens the same tab.
- **Ask AI** and any button that sends a question return to the Overview tab with the assistant in view.
- **Edit profile** and **Sign out** live in the ☰ menu on phones, away from the logo. Buttons and links are at least 44px tall, and text inputs use 16px text so phones don't zoom in.
- Wider screens are unchanged: every section shows on one page with the side navigation.

Sign-ins last 30 days, so the installed app doesn't ask again after it is closed. Opening the home page or the logo while signed in goes straight to the account's dashboard (or onboarding if it isn't finished).

The [`mobile/`](mobile) folder contains the Android app: a small Capacitor 8 project that opens the hosted site in a Trusted Web Activity, so Google sign-in, Gmail consent and cookies stay in the browser rather than an embedded WebView. Package ID `com.jasondsouza.placement`; current build 1.3.0. Opening the app goes straight to the site's home address, which shows a signed-in person their own dashboard and everyone else the public page. Chrome hides its address bar only after the site's [Digital Asset Links file](public/.well-known/assetlinks.json) matches the app's signing certificate. See [mobile/README.md](mobile/README.md) for building, signing and device testing. The signing key and its password stay in ignored local files and are never committed.

## Architecture

```mermaid
flowchart TD
    UI[Student / TPO / Company dashboards] --> API[Authenticated Next.js route handlers]
    API --> ACCESS[Account, role, ownership and consent checks]
    ACCESS --> GRAPH[LangGraph workflows and validated LangChain tools]
    GRAPH --> DB[(PostgreSQL + pgvector)]
    GRAPH --> LLM[Configured DeepSeek / Groq models]
    GRAPH --> WEB[Public job feeds and web discovery]
    WEB --> EVIDENCE[Source validation and transactional write-back]
    EVIDENCE --> DB
    DB --> RESULTS[Scoped saved results and streaming responses]
    RESULTS --> UI
    GOOGLE[Google sign-in / separately consented Gmail] --> API
    EXT[Paired browser extension] --> API
```

The server establishes identity and permissions before any model or tool runs. Model output is validated with Zod; models do not supply account identities, unrestricted SQL or authorization decisions. External discoveries that pass validation are committed before they are returned as saved results.

## Technology stack

| Area | Implementation |
| --- | --- |
| Application | Next.js 16.4.6 App Router, React 19.3.1, TypeScript 6.0 |
| UI | Tailwind CSS 4, shadcn/ui conventions, Radix Slot, Lucide icons |
| Database | PostgreSQL, pgvector, Drizzle ORM and versioned SQL migrations |
| Agent orchestration | LangChain and LangGraph |
| Chat and structured generation | Configurable DeepSeek, Groq and explicit OpenAI adapters |
| Public discovery | Serper (Google results) in production, falling back to DeepSeek Search/Fetch if Serper fails; Firecrawl alternative |
| Job listings | Jooble, optional SerpApi and public Ashby/Greenhouse/Lever boards |
| Authentication | Google OpenID Connect, server-verified sessions and stored role grants |
| Voice transcription | Groq Whisper; optional browser speech recognition |
| Semantic matching | Transformers.js, pinned MiniLM model, CPU inference and cached pgvector embeddings |
| Documents | Browser PDF.js/DOCX text extraction; server PDF export with embedded local fonts |
| Testing | Vitest, PGlite PostgreSQL with pgvector, controlled provider transports |
| Hosting | Vercel configuration included; hosted PostgreSQL such as Neon or Supabase |
| Android | Capacitor 8.6 launcher opening the site in a Trusted Web Activity ([mobile/](mobile)) |

Package versions are pinned in [package.json](package.json) and [package-lock.json](package-lock.json).

## Run locally

### 1. Requirements

- **Node.js 22.13 or later within Node 22**; the project engine is `>=22.13.0 <23`.
- npm, with the checked-in lockfile used through `npm ci`.
- PostgreSQL with the `vector` extension, either hosted or local.
- A Google web OAuth client for real sign-in.
- Provider credentials only for the optional integrations you intend to use.
- Docker Desktop or Docker Engine if you want the supplied local database.

### 2. Clone and install

```sh
git clone https://github.com/YOUR_GITHUB_USER/meridian.git
cd meridian
npm ci
cp .env.example .env.local
```

Replace `YOUR_GITHUB_USER` with the GitHub account that owns this copy. The checked-in `.env.example` lists every server setting. Copy it to `.env.local` and fill your own values. Never commit `.env`, `.env.local`, keystores or service-account files. Those paths are already ignored.

`cp` also works as an alias in Windows PowerShell. Alternatively use `Copy-Item .env.example .env.local`.

### 3. Start a database

For the supplied local PostgreSQL 17 + pgvector container:

```sh
docker compose up -d postgres
```

The development connection in `.env.example` matches this container. It binds PostgreSQL to `127.0.0.1:5432` and uses a named volume. These are local development credentials; configure your own protected connection for hosting.

For Neon, Supabase or another provider, set `DATABASE_URL` privately. If your runtime URL uses a connection pooler, provide the provider's direct administrative URL as `MIGRATION_DATABASE_URL` for migrations.

### 4. Configure sign-in

Set the following in `.env.local`:

```dotenv
APP_URL=http://127.0.0.1:3000
DATABASE_URL=postgresql://placement:placement@localhost:5432/placement
DASHBOARD_SESSION_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
```

Fill the blank values locally. Generate a session secret with:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Create a **Web application** OAuth client in Google Cloud and register the exact callback:

```text
http://127.0.0.1:3000/api/auth/callback
```

Use the same hostname throughout a session. `localhost` and `127.0.0.1` are different origins. If Google's app is in Testing, add the accounts that will sign in as test users.

### 5. Apply migrations and launch

```sh
npm run setup:check
npm run db:migrate
npm run setup:check:db
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Sign in at `/signin` and complete `/onboarding`.

The landing and configuration pages can render before integrations are configured. Real accounts need the database and Google settings; AI, job-provider, Gmail and voice features require their respective settings.

### Optional fictional development preview

Set `DASHBOARD_DEMO_ENABLED=true` only for an isolated development preview under `npm run dev`. This flag has no effect in production. Preview commands do not call live providers. `npm run db:seed` creates fictional fixtures and must only target a disposable development database.

## Environment configuration

[.env.example](.env.example) is the configuration reference. Keep real values in ignored environment files or your hosting provider's secret settings. Never use a `NEXT_PUBLIC_` variable for a provider credential, database URL or server secret.

### Core and authentication

| Variable | Purpose |
| --- | --- |
| `APP_URL` | Exact application origin; HTTPS for public deployments |
| `DATABASE_URL` | Server-side PostgreSQL connection |
| `MIGRATION_DATABASE_URL` | Optional direct/admin migration connection |
| `DASHBOARD_SESSION_SECRET` | Random session-signing secret of at least 32 bytes |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google web OAuth client |
| `DASHBOARD_DEMO_ENABLED` | Development-only fictional preview flag |
| `ADMIN_EMAILS` | Comma-separated Google emails allowed to open `/admin` and invite placement officers and company representatives |

### AI routing

The example configuration routes the main career workflows to DeepSeek and the import/tracker helpers to Groq:

```dotenv
AI_PROVIDER=deepseek
AI_CV_PROVIDER=deepseek
AI_SCOUT_PROVIDER=deepseek
AI_DASHBOARD_PROVIDER=deepseek
AI_TRACKER_PROVIDER=groq
AI_IMPORT_PROVIDER=groq
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=deepseek-flash
GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-20b
SCOUT_SEARCH_PROVIDER=deepseek
```

Per-workflow provider settings override the global provider. Optional model settings include `DEEPSEEK_CV_MODEL`, `DEEPSEEK_SCOUT_MODEL`, `DEEPSEEK_DASHBOARD_MODEL`, `GROQ_TRACKER_MODEL` and `GROQ_IMPORT_MODEL`. An OpenAI adapter is available through explicit configuration and `OPENAI_API_KEY`.

The onboarding import helper uses its separately disclosed Groq destination. Voice uses Groq Whisper independently of the selected chat provider. Missing keys, quota errors or invalid output do not silently switch to another provider.

### Discovery and job listings

| Variable | Purpose |
| --- | --- |
| `GITHUB_TOKEN` | Optional server token for bounded public repository reads; private repositories are not fetched |
| `SCOUT_SEARCH_PROVIDER` | `deepseek` (default), `serper` or `firecrawl`. The live site uses `serper`; if a Serper search fails (quota used up, key missing or an outage), that search falls back to DeepSeek Search/Fetch |
| `SERPER_API_KEY`, `FIRECRAWL_API_KEY` | Keys for the corresponding Scout provider. Serper's free plan is 2,500 searches once, not per month |
| `ENRICHMENT_SEARCH_PROVIDER` | Optional provider for background company enrichment; defaults to `deepseek` |
| `JOOBLE_API_KEY` | Job discovery key for the selected Jooble country |
| `JOOBLE_API_COUNTRY` | `in` by default; must match the country that issued the key |
| `SERPAPI_API_KEY` | Optional Google Jobs provider; distinct from Serper |
| `JOB_FEEDS_JSON` | Optional supported employer-board catalog |

Example public employer feed configuration:

```dotenv
JOB_FEEDS_JSON=[{"provider":"ashby","board":"supabase","companyName":"Supabase","domain":"supabase.com"}]
```

A configured board is a source to query, not a guarantee of a matching vacancy. API subscriptions, usage balances and provider quotas are separate from this repository.

### Optional Gmail integration

| Variable | Purpose |
| --- | --- |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Stable, base64-encoded random 32-byte AES-256-GCM key |
| `CRON_SECRET` | At least 32 bytes; authenticates scheduled Gmail checks |
| `GMAIL_PUBSUB_TOPIC` | Full Google Cloud Pub/Sub topic path |
| `GMAIL_PUBSUB_SUBSCRIPTION` | Full push subscription path |
| `GMAIL_PUBSUB_AUDIENCE` | Exact hosted tracker endpoint URL |
| `GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL` | Dedicated push-authentication service account |

Generate a Gmail encryption key with `randomBytes(32).toString('base64')`. Preserve that key across releases; changing it prevents existing encrypted refresh tokens from being read.

## Accounts and role access

| Role | Entry point | Access boundary |
| --- | --- | --- |
| Student | `/dashboard/student` | Own profile, applications, workspaces and resume versions |
| TPO | `/dashboard/tpo` | Exact assigned college and currently consenting students |
| Company | `/dashboard/company` | Assigned company, its postings and submitted applicants |

Sessions are signed, server-revocable cookies that last 30 days. A signed-in visitor to `/` is sent to their dashboard, or to `/onboarding` if the profile isn't finished.

New Google accounts become students. Public registration cannot choose a privileged role. Administrators issue single-use, email-bound invitations.

**From the website:** signed-in accounts whose email is in `ADMIN_EMAILS` see **Invite people** in their dashboard menu, which opens `/admin`. There they choose the person's Google email, the role (placement officer or company representative, with a company search for the latter), the college and how long the link works (1, 3 or 7 days). The link is shown once to copy and send yourself; the app doesn't email it. Recent invitations are listed as waiting, accepted or expired, and a waiting one can be cancelled. Everyone else gets a 404 at `/admin`, and its API refuses requests from other sites.

**From the command line**, with the same rules:

```sh
npm run account:invite -- --help

npm run account:invite -- \
  --email officer@example.edu \
  --role tpo \
  --college "Example College" \
  --hours 24
```

On PowerShell, run the command on one line or use PowerShell's line-continuation syntax instead of the shell backslashes above.

For a company representative, use `--role company --company-id <existing-company-uuid>` and the required `--college` label. The CLI prints a private invitation link; it does not email it. The invited person must sign in with the invitation's exact Google email. Accepting an invitation for an existing student account changes its role.

College labels for private campus authorization are exact. Public alumni lookup aliases do not grant membership or widen tenant access.

## AI workflows and token efficiency

| Workflow | Main work | Example provider route |
| --- | --- | --- |
| CV generator | Read owned profile, reuse/fetch GitHub evidence, extract JD terms, generate and validate a structured draft | DeepSeek |
| Career Scout | Parse criteria, query the lake, retrieve public evidence, validate discoveries, save and reread matches | DeepSeek + Search/Fetch |
| Application tracker | Classify a consented recruitment event and apply a supported, account-bound stage update | Groq |
| Dashboard coordinator | Interpret saved-data questions and execute authorized query tools | DeepSeek; selected exact presets run locally |
| CV import helper | Extract supported fields from consented plain CV text into an editable draft | Groq |
| Voice transcription | Convert an explicitly uploaded recording to an editable command draft | Groq Whisper |

The graphs avoid paying for a model to repeat a tool name and arguments the server already knows. Those deterministic steps execute as validated bound LangChain tools; inference remains in the steps that need interpretation or generation.

Additional controls include:

- A 24-hour, validated GitHub evidence cache bound to the current student and GitHub username.
- A bounded 15-minute cache for repeated CV keyword extraction, separated by account, exact JD, provider/model configuration and prompt version.
- Bounded public-document caches and deduplication of concurrent identical retrievals.
- Compact structured schemas, relevant model-only evidence projections and full-source grounding before saving.
- Local parsing for supported simple alumni requests and exact saved-data command presets.
- Persistent import limits and bounded model/output sizes.
- Local CPU embeddings and fingerprinted vector reuse for candidate matching.

These reduce avoidable requests and payloads. Actual token usage, charges, rate limits and hosting costs depend on the configured services and workload; the application does not guarantee unlimited free API use.

### CV generation contract

The generator selects relevant repository evidence and returns a structured resume containing a target role, summary, skills, experience, selected projects, education and certifications. Unsupported technologies, degrees, employers or metrics must not become saved facts. A generated match score is an internal estimate, not a result from an employer's ATS.

GitHub evidence is optional. With no saved GitHub username, or one GitHub reports as not found, the generator skips the repository tool and builds the CV from the saved profile alone, and the assistant says so. A slow or malformed single repository is skipped rather than failing the whole draft.

Generation is bound to the selected job and authenticated student. A draft that fails structure or grounding is not saved as a successful resume. A bounded correction may run against the same evidence; repeated failure remains an error. Saved versions export to single-column A4 PDFs with selectable text and embedded local fonts.

Unchanged CV drafts reopen immediately from a private account-and-job cache, with a reuse notice and **Generate a new version** available. Reuse requires the same CV profile, resolved role/JD, GitHub username, repository evidence and model/prompt version; the cached draft is validated again. Expired GitHub evidence is refreshed before reuse. A matching hit makes no new AI calls. Concurrent requests for the same account/job are coordinated, and a failed regeneration preserves the earlier draft. The latest generated draft is retained until replaced or its account/job is deleted. Reviewed versions and submitted CVs stay separate; older drafts without fingerprints need one fresh generation before automatic reuse.

### Candidate matching

The server uses the pinned `Xenova/all-MiniLM-L6-v2` model through Transformers.js on CPU. Native 384-dimensional embeddings are normalized and zero-padded into the existing 1,536-dimensional database vectors. This preserves cosine similarity and does not use a paid embedding API.

Model assets download on a cold start; candidate/JD text is inferred inside the app process. Input fingerprints invalidate stale cached vectors. The result combines semantic similarity with explicit saved-skill and repository evidence, labels partial coverage and rechecks access before returning. It supports human review rather than automatically deciding employment eligibility.

## Central data lake

The shared lake stores public companies, published professional contacts, alumni and associated source evidence. A saved public alumnus is separate from a private student account.

The Scout follows a read-through/write-back flow:

1. Parse the requested company, person, location, college, employer type and work-policy criteria.
2. Query matching internal records and provenance first.
3. Retrieve public evidence when the discovery workflow needs more results. A request about one named company first finds that company's own site, so its domain is known.
4. For each company, search individual LinkedIn profiles for the requested roles (for example recruiter, HR or founder). Up to three companies are checked at the same time, within the same search and record limits; saves still happen one batch at a time.
5. Validate identities, employer relationships, education evidence, public URLs and requested facts.
6. Transactionally upsert accepted companies, contacts and evidence; deduplicate known company domains and canonical individual LinkedIn URLs.
7. Return matching saved records after the write succeeds.

Alumni searches can be limited by employer type. "Alumni at banks", "at startups" or "in fintech" become a sector filter rather than a company name: a startup is a company tagged as one or with at most 200 people, and other sectors match the employer's name or industry tags. Current students, faculty and college staff are not shown as working alumni.

Published work emails are preferred when supported. A real LinkedIn profile supplies an outreach route when an email is unavailable. Missing facts stay unknown; a guessed email or LinkedIn URL is not a verified contact.

Searches may also show **Unverified web lead** cards pointing to actual retrieved public pages. These are clearly separate from confirmed alumni and contacts and are not silently inserted as verified records. Provider errors and failed database writes are reported explicitly.

The student's **Someone to start with** section uses the main College field. Education entries do not change that saved college. Most colleges currently match by the full saved name; SFIT has an explicit public-lookup alias mapping. Keep public lookup normalization separate from private tenant authorization.

The hosted application's populated lake is not a downloadable seed dataset in this repository. New installations build their own lake through authorized searches and imports.

## Gmail application tracking

Google login does not connect the inbox. Students separately consent to `gmail.readonly` from their dashboard. Enable the Gmail API in the same Google Cloud project and configure the encryption key before connecting.

If Google expires or revokes that grant, checks pause and **Reconnect Gmail** renews consent without resetting pending tracking history. An external OAuth app left in Google's Testing mode receives Gmail refresh tokens that expire after seven days; production OAuth setup is separate from deploying this code. See [Gmail authorization recovery](docs/gmail-oauth-recovery.md).

The tracker recognizes application confirmations, assessments, interviews, offers and rejections. Updates must match a known application and pass email-evidence checks. Ambiguous or unsupported messages become review items rather than invented applications or stages. Supported messages append deduplicated stage history.

**Find applications in your inbox** turns flagged emails into applications the student hasn't added yet. The AI reads up to 30 recent flagged emails, three at a time, and proposes the company, role and stage for each; a proposal is kept only when the company, role, stage and the student's own candidacy are each quoted from that email, so job alerts and announcements are dropped. The student reviews and can edit each one, then **Add** tracks it at that stage, links its Gmail conversation so later emails update it, and marks the email resolved. A role the student already tracks is updated rather than duplicated, and an email never moves an application backwards or out of an offer or rejection. Nothing is saved until the student adds it.

For a flagged email, **Ask AI to review** (or the bulk **Review flagged emails** button, up to three at a time) sends that email's sender, subject and text, with the names of the student's saved applications, to the tracker AI. It runs even while an inbox check is in progress: the panel waits for the running check instead of ignoring the click. The AI either updates a matching application's stage, leaves it unchanged, marks the email as not an application update, or keeps it as **Needs your input** with its reasoning; the student can then resolve it by hand. See [Gmail AI review](docs/gmail-ai-review.md).

Connections start at the current mailbox history; historical email is not silently imported. The app excludes sent mail, drafts, spam, trash and attachments from classification and does not follow email links. Complete email bodies are not persisted by the app.

Available check paths:

- The visible student dashboard performs throttled periodic checks.
- `npm run gmail:sync` performs one scheduler pass against the running application.
- `npm run gmail:worker` runs the local worker.
- A configured scheduler can call `/api/cron/gmail` with the server secret.
- Optional authenticated Google Pub/Sub pushes reach `/api/agents/tracker`.

Deploying the scheduler endpoint does not create a recurring schedule. Configure and verify your scheduler or Pub/Sub delivery separately. See [Gmail tracking](docs/gmail-tracking.md) for setup, consent, review and recovery behavior.

## Voice commands

Click **Voice**, review the disclosure, select **Record**, then stop and explicitly choose **Transcribe**. The transcript returns to the editable draft and only becomes a command when sent.

- Microphone access requires HTTPS or a supported localhost context.
- The explicit recorder supports Chromium browsers such as Brave without depending on their speech-recognition service.
- Groq Whisper uses `GROQ_API_KEY`, independently of chat-model routing.
- Recordings are bounded to 60 seconds and uploads to 1 MiB.
- The app processes audio in memory and does not save audio or transcripts to PostgreSQL.
- Optional browser dictation depends on `SpeechRecognition` / `webkitSpeechRecognition` support and browser policy.

See [voice transcription](docs/voice-transcription.md) for formats, cancellation, budgets and recovery.

## Browser extension

The `extension/` directory contains a Manifest V3 extension for reviewed application capture.

For local development, load that folder unpacked in a Chromium browser's extensions page. Its source configuration targets `http://127.0.0.1:3000`. Pair it through the student's **Browser connections** panel using the short-lived code and matching extension ID.

For a hosted package, run the PowerShell packaging script with your exact HTTPS application origin:

```powershell
pwsh -File scripts/package-browser-extension.ps1 -AppOrigin https://your-placement.example
```

This creates `public/downloads/next-move-hosted-extension.zip` with the exact origin and optional host permission. Rebuild that archive for your own deployment rather than reusing another installation's origin.

Capture is user initiated and reviewed. The extension does not copy passwords, cookies, form contents or resume files, and it does not submit applications. Pairing tokens are revocable; the API binds captures to the paired student and registered extension origin. See [browser capture](docs/browser-capture.md).

## Database and migrations

The core placement tables are:

| Table | Stores |
| --- | --- |
| `users` | Roles, college, profile, public repository cache and candidate vectors |
| `companies` | Shared company identities and supported public metadata |
| `contacts_and_alumni` | Published professional contact routes and college evidence |
| `jobs` | Campus/direct roles, JDs, keywords and job vectors |
| `applications` | Owned job pipeline, tailored CV reference and stage state |
| `college_company_Outreach` | College-company relationship stages and notes |

Operational schemas add stored access grants, invitations, job provenance, source evidence, application history/workspaces, resume versions, Gmail receipts/leases, browser pairings and matching metadata. Inspect [src/db/schema](src/db/schema) and [drizzle](drizzle) for the full current schema.

```sh
npm run db:generate
npm run db:check
npm run db:migrate
npm run db:studio
```

Use the checked-in versioned migrations. They include the pgvector extension and operational schemas; a generic schema push is not a substitute. `users.cgpa` supports the full 10.00 value. The mixed-case `college_company_Outreach` name must be quoted when used in raw SQL.

For isolated fixtures only:

```sh
npm run db:seed
```

Seeded identities, employers, events and contact links are fictional. Seeding does not contact external services or establish real hiring relationships. Never seed a database that contains real users.

## API overview

The application uses App Router route handlers with account checks and bounded inputs. These are application endpoints, not public administrative APIs.

| Path / group | Responsibility |
| --- | --- |
| `/api/auth/google`, `/api/auth/callback`, `/api/auth/logout` | Google login, verified callback and session revocation |
| `/api/dashboard/command` | Shared typed command workflow with streamed status/result/error events |
| `/api/dashboard/voice` | Authenticated, explicitly submitted transcription |
| `/api/jobs`, `/api/jobs/refresh`, `/api/jobs/matches` | Listings, provider refresh and student role matching |
| `/api/workspace/profile` and `/import` | Owned profile updates and consented CV-text import |
| `/api/workspace/applications/**` | Application state, private workspace, CV draft, versions and PDF export |
| `/api/company/jobs/**` | Assigned company's authored job postings |
| `/api/campus/**` | Campus drives, relationships and reviewed proposals |
| `/api/candidates/match` | Authorized semantic candidate ranking |
| `/api/placement/intelligence` | Scoped placement metrics and next steps |
| `/api/integrations/gmail/**` | Consent, connection status, synchronization and human review |
| `/api/agents/tracker` | Authenticated Google Pub/Sub tracker entry point |
| `/api/cron/gmail` | Secret-authenticated scheduler entry point |
| `/api/browser-capture/**` | Pairing, devices, revocation and reviewed extension capture |

The browser cannot supply a different user identity to gain access. Signed, expiring campus proposals are revalidated against current access and record versions when confirmed.

## Project structure

```text
src/
  app/                      App Router pages and API route handlers
    dashboard/              Student, TPO and company entry points
  components/               Shared UI, role dashboards and workflow panels
  db/
    schema/                 Public placement and operational tables
    seed/                   Fictional development fixtures
  lib/
    agents/                 CV generator, Scout and tracker graphs/services
    ai/                     Provider adapters, structured output and limits
    auth/                   Google identity, stored grants and invitations
    dashboard/              Scoped reads, command streaming and speech
    jobs/                   Job providers, provenance and ingestion
    workspace/              Owned profile and application mutations
    application-workspace/  Notes, snapshots, stage history and resume versions
    profile-import/         CV text extraction, mapping and review
    resumes/                Resume validation, review and PDF export
    gmail/                  Consent, encrypted tokens, checks and review
    browser-capture/        Paired extension access and capture persistence
    company-jobs/           Company-authored postings
    campus/                 Drive/outreach operations and signed proposals
    candidate-matching/     Local model, fingerprinted vectors and ranking
    placement-intelligence/ Scoped metrics and evidence-backed suggestions
drizzle/                    Versioned migrations and schema snapshots
extension/                  Chromium Manifest V3 extension source
mobile/                     Android app (Capacitor launcher, Trusted Web Activity, release scripts)
public/                     Static assets, fonts and hosted extension package
scripts/                    Setup, migrations, invitations and diagnostics
tests/                      Isolated tests and controlled provider transports
docs/                       Feature setup and behavior guides
.env.example                Blank integration keys and local development defaults
```

## Development commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local Next.js server with Webpack |
| `npm run build` | Build the production application |
| `npm start` | Run the built production application |
| `npm test` | Run the Vitest suite |
| `npm run test:watch` | Watch tests during development |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Generate Next.js types and run TypeScript |
| `npm run setup:check` | Validate configuration without displaying secret values |
| `npm run setup:check:db` | Include explicit database readiness checks |
| `npm run demo:check` | Inspect integration configuration only |
| `npm run demo:check:db` | Read administrator-only aggregate diagnostics |
| `npm run embeddings:check` | Download/load the pinned model and test synthetic local inference |
| `npm run db:generate` / `db:check` / `db:migrate` | Manage versioned schema changes |
| `npm run db:seed` | Insert fictional development fixtures only |
| `npm run db:studio` | Open Drizzle Studio for the configured database |
| `npm run account:invite -- --help` | Show administrator invitation arguments |
| `npm run gmail:sync` / `gmail:worker` | Run explicit Gmail scheduler checks |

The Webpack option is intentional for the tested Windows development environment. Keep the lockfile when installing or updating packages.

## Testing

```sh
npm test
npm run lint
npm run typecheck
npm run db:check
npm run build
```

Database tests run checked-in migrations inside isolated PGlite PostgreSQL engines with pgvector. They cover account/tenant boundaries, constraints, transactions, deduplication, seeding, source validation, resume grounding, stage history, consent, capture and candidate access. Provider tests use controlled transports rather than real private accounts or live paid calls.

The Android launcher has its own tests: run `npm ci` and `npm test` inside `mobile/` (see [mobile/README.md](mobile/README.md) for browser and device checks).

`npm run embeddings:check` is separate: it may download the fixed public model assets and performs real CPU inference on synthetic text. It does not load student records or connect to the database.

Passing tests or building the application does not establish a real Google, Gmail, employer or signed-in browser integration. Complete a walkthrough with accounts and services you control before relying on a production installation.

## Deployment

The included [vercel.json](vercel.json) configures Next.js, the `sin1` region, a production build and the synthetic embedding check. The install command skips the unused ONNX CUDA/TensorRT download while retaining CPU inference.

1. Import this repository into your Vercel project or deploy with the Vercel CLI.
2. Provision a PostgreSQL database with pgvector and apply the migrations through the correct direct migration connection.
3. Configure environment values privately for the intended deployment environment.
4. Set `APP_URL` to the exact final HTTPS origin and register its `/api/auth/callback` with Google.
5. Configure only the AI/discovery integrations you intend to use.
6. Repackage the browser extension for that exact origin if needed.
7. Set up and independently verify a scheduler/Pub/Sub delivery if background Gmail tracking is required.
8. Verify sign-in, each granted role, account isolation and the end-to-end workflows on the final hostname.

Semantic model initialization needs outbound access to the pinned public model assets and a writable temporary directory. Cold starts, hosting memory/CPU, database storage and service allowances still apply.

Pushing source code does not provision credentials, transfer a production database or automatically configure your Google project. Set `APP_URL` to the hostname you actually deploy.

## Privacy and security

The public `/privacy` page describes account data, separate Gmail consent and AI processing, role-based sharing, retention and user controls. It is linked from the homepage, sign-in and Gmail panel. Review and adapt the operator contact and disclosures for your own installation before publishing it or using it in Google OAuth branding.

- Google sign-in requests identity scopes; Gmail is a separate explicit consent.
- Accounts bind to Google's verified subject identifier. Similar email addresses do not link accounts automatically.
- Role/company grants are stored server-side, rechecked on protected operations and changed through administrator invitations.
- Students control college sharing; TPO reads remain scoped to the exact assigned college and current consent.
- Private application notes, CV payloads, inbox contents and manually pasted JDs remain outside other roles' views.
- Secret values stay on the server; environment files, private links, build output and local work notes are excluded from Git.
- Gmail refresh tokens use authenticated encryption. The app does not persist full email bodies, original imported CV files or voice recordings.
- Public discovery text and model output remain untrusted; supported facts, public URLs and structured contracts are validated before persistence.
- Database writes are ownership checked and transactional. Reviewed campus changes recheck signatures, expiry, access and optimistic concurrency.
- Browser capture uses expiring/revocable account-bound tokens and exact extension origins rather than wildcard CORS.
- Source provenance and unverified-lead labels make the evidence boundary visible. Public profile claims can become stale and do not establish willingness to refer or current hiring.

Review the configured providers' data policies, quotas and any enrichment redistribution terms for your deployment. No paid plan, billing upgrade, email outreach or job submission is enabled merely by installing the code.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Sign-in cannot complete | Exact `APP_URL`/Google callback match, OAuth test-user access, credentials and applied migrations |
| TPO/company dashboard redirects | Accept an unexpired invitation with its exact Google email; ordinary signup creates a student |
| No students in the TPO view | Exact college label, student sharing consent and current role grants |
| Alumni panel is empty | Main College field, matching full institution name and actual sourced lake records |
| No Jooble listings | Country-specific key, `JOOBLE_API_COUNTRY`, provider availability and actual matching vacancies |
| Voice is unavailable or interrupted | HTTPS/localhost, microphone permission, explicit recorder mode and configured Groq transcription |
| Provider rate limit | Follow the displayed retry time and inspect the selected provider's quota; the app does not bypass limits |
| Invalid CV draft | Review the profile/GitHub evidence and target JD; unsupported drafts are intentionally not saved |
| Gmail cannot connect | Gmail API enabled, separately granted consent, allowed test user and stable encryption key |
| Gmail does not update in the background | A running local worker, configured scheduler or authenticated Pub/Sub delivery is required |
| Semantic model is unavailable | Access to fixed public assets, writable temporary storage and sufficient host CPU/memory |
| Extension cannot pair | Exact app origin, installed extension ID, unexpired pairing code and required optional host permission |
| Database readiness fails | Correct URL/TLS settings, extension privileges and all migrations applied |

## Documentation

| Guide | Covers |
| --- | --- |
| [Production setup](docs/production-setup.md) | Deployment, account configuration and first-use checks |
| [AI providers](docs/ai-providers.md) | Workflow routing, structured output, budgets and request savings |
| [Search providers](docs/search-providers.md) | Public Search/Fetch adapters, evidence and caching |
| [Alumni discovery](docs/alumni-discovery.md) | College, company and city searches with provenance |
| [Unverified Scout results](docs/unverified-scout-results.md) | Public lead cards and verified-record boundaries |
| [Company discovery](docs/company-discovery.md) | Company criteria and discovery behavior |
| [Company postings and campus changes](docs/company-jobs-reviewed-campus-actions.md) | Job editing and reviewed operational proposals |
| [Matching and placement intelligence](docs/candidate-matching-placement-intelligence.md) | Local embeddings, authorized ranking and analytics |
| [CV import](docs/cv-import.md) | File extraction, consent and draft review |
| [Voice transcription](docs/voice-transcription.md) | Recorder flow, formats, limits and privacy |
| [Gmail tracking](docs/gmail-tracking.md) | Separate Gmail consent, polling, push and review |
| [Gmail AI review](docs/gmail-ai-review.md) | Asking the AI about flagged emails and resolving them by hand |
| [Gmail authorization recovery](docs/gmail-oauth-recovery.md) | Expired or revoked Gmail consent |
| [Android app](mobile/README.md) | Building, signing and testing the Android launcher |
| [Browser capture](docs/browser-capture.md) | Extension pairing, reviewed capture and revocation |
| [Design system](DESIGN.md) | Typography, palette, layout and interface conventions |

## Credits and licensing

This repository does not include a license file from the upstream project. The application logic, schema and workflows come from [Placement by Jason Dsouza](https://github.com/jasondsouza27/placement). Meridian changes the product name, visual identity, public copy and this documentation. Keep that attribution when you share the code. Resume fonts under `public/fonts/resume/` stay under their own SIL Open Font License (`public/fonts/resume/OFL.txt`).

Before a public deployment, replace the operator paragraph on `/privacy` with your name and contact email, register your own Google OAuth client, and issue your own API keys. The Android launcher display name is Meridian. Its package id remains `com.jasondsouza.placement`, and the Trusted Web Activity still opens the original hosted origin until you change it and supply your own signing certificate and Digital Asset Links file. Do not publish that Android package as a separate Play listing without those changes.

## Credentials you must obtain

| Variable | Where to get it |
| --- | --- |
| `DATABASE_URL` | Your own PostgreSQL with the `vector` extension (local Docker, Neon or Supabase). The example URL is only for the local compose database. |
| `DASHBOARD_SESSION_SECRET` | Generate locally: `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | A Google Cloud OAuth web client you create. Authorized redirect URI must be `APP_URL` + `/api/auth/callback`. |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Your own Base64-encoded 32-byte key, only if you enable Gmail tracking. |
| `DEEPSEEK_API_KEY`, `GROQ_API_KEY`, optional `OPENAI_API_KEY` | Accounts on those providers. The app calls the provider named by `AI_*_PROVIDER`. |
| `GITHUB_TOKEN` | Optional GitHub personal access token for higher public REST rate limits. Private repositories are not fetched. |
| `SERPER_API_KEY`, `FIRECRAWL_API_KEY`, `JOOBLE_API_KEY`, `SERPAPI_API_KEY` | Optional discovery providers. Jooble keys are country-specific (`JOOBLE_API_COUNTRY`). |
| `CRON_SECRET` and `GMAIL_PUBSUB_*` | Optional, only for scheduled or push Gmail sync on infrastructure you control. |
| `ADMIN_EMAILS` | Google addresses allowed to open `/admin`. |

No API key is stored in the repository. `.env.example` ships with empty secrets.
