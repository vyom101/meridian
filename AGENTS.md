# Project Specification: Native AI College Placement & Data Lake Platform

## 1. System Overview & Core Rules for Codex
- **Architecture:** Single Next.js (App Router) multi-tenant web application with role-based dashboards (`student`, `tpo`, `company`) backed by Serverless Postgres (Neon/Supabase) + `pgvector`.
- **Interface:** Voice and Text command bar present across all three dashboards. All heavy lifting is executed via tool-calling Agentic AI workflows.
- **Data Lake Rule (Read-Through & Write-Back):** Every external search performed by a student, TPO, or company agent MUST automatically upsert discovered companies, HR contacts, and alumni into the central Postgres database before returning the response to the user.

---

## 2. Exact Database Schema (PostgreSQL + pgvector)

### Table 1: `users`
Stores authentication, role, static resume data, and integration tokens.
- `id`: UUID (Primary Key, default `gen_random_uuid()`)
- `role`: ENUM (`'student'`, `'tpo'`, `'company_rep'`)
- `full_name`: TEXT NOT NULL
- `email`: TEXT UNIQUE NOT NULL
- `college_name`: TEXT NOT NULL
- `graduation_year`: INT (Nullable for TPO/Company)
- `cgpa`: NUMERIC(3,2) (Nullable)
- `github_username`: TEXT (Nullable)
- `linkedin_url`: TEXT (Nullable)
- `static_profile_json`: JSONB (Stores structured arrays of `past_experience`, `education`, `certificates`, and `skills`)
- `github_cached_repos_json`: JSONB (Cached repository metadata, README summaries, languages, and dependency frameworks fetched from GitHub API)
- `gmail_oauth_refresh_token`: TEXT (Encrypted, used by Inbox Tracker Agent)
- `profile_embedding`: VECTOR(1536) (Embedding of student's skills + GitHub projects for semantic matching by Company Agent)
- `created_at`: TIMESTAMPTZ DEFAULT NOW()

### Table 2: `companies` (Central Data Lake - Entity 1)
Populated organically via agent searches and official TPO partnerships.
- `id`: UUID (Primary Key)
- `name`: TEXT NOT NULL
- `domain`: TEXT UNIQUE (Used for deduplication, e.g., `acme.in`)
- `headcount_range`: TEXT (e.g., `'1-10'`, `'10-20'`, `'20-50'`, `'50-200'`, `'200+'`)
- `hq_location`: TEXT (e.g., `'Mumbai'`, `'Bengaluru'`)
- `work_policy`: ENUM (`'remote'`, `'hybrid'`, `'onsite'`, `'unknown'`)
- `industry_tags`: TEXT[] (e.g., `['FinTech', 'SaaS', 'AI']`)
- `discovered_by_user_id`: UUID REFERENCES `users(id)`
- `last_enriched_at`: TIMESTAMPTZ DEFAULT NOW()

### Table 3: `contacts_and_alumni` (Central Data Lake - Entity 2)
Stores HR contacts, founders, and college alumni discovered by the Scout Agent.
- `id`: UUID (Primary Key)
- `company_id`: UUID REFERENCES `companies(id)` ON DELETE CASCADE
- `full_name`: TEXT NOT NULL
- `job_title`: TEXT NOT NULL
- `seniority_level`: ENUM (`'cxo'`, `'vp'`, `'director'`, `'manager'`, `'recruiter'`, `'ic'`)
- `email`: TEXT (Nullable — populated if verified email is found)
- `linkedin_url`: TEXT UNIQUE NOT NULL (Fallback contact method if email is missing)
- `location`: TEXT
- `is_alumni`: BOOLEAN DEFAULT FALSE
- `alumni_college_name`: TEXT (Nullable, indexed for fast alumni queries)
- `alumni_graduation_year`: INT (Nullable)
- `source_query`: TEXT (The natural language search that discovered this contact)
- `created_at`: TIMESTAMPTZ DEFAULT NOW()

### Table 4: `jobs`
Tracks both formal TPO drives and off-campus/direct roles discovered by students.
- `id`: UUID (Primary Key)
- `company_id`: UUID REFERENCES `companies(id)`
- `title`: TEXT NOT NULL
- `jd_raw_text`: TEXT NOT NULL
- `extracted_ats_keywords`: TEXT[]
- `channel`: ENUM (`'on_campus_tpo'`, `'direct_off_campus'`)
- `location`: TEXT
- `work_policy`: ENUM (`'remote'`, `'hybrid'`, `'onsite'`)
- `jd_embedding`: VECTOR(1536)
- `created_at`: TIMESTAMPTZ DEFAULT NOW()

### Table 5: `applications`
Tracks the real-time stage of every student application (updated manually or via the Email/Laptop Tracker Agent).
- `id`: UUID (Primary Key)
- `student_id`: UUID REFERENCES `users(id)`
- `job_id`: UUID REFERENCES `jobs(id)`
- `applied_via`: ENUM (`'college_tpo'`, `'direct_portal'`, `'cold_outreach'`)
- `stage`: ENUM (`'saved'`, `'applied'`, `'oa_received'`, `'interview_scheduled'`, `'offer_received'`, `'rejected'`)
- `tailored_cv_json`: JSONB (The exact ATS resume payload generated for this application)
- `tailored_cv_pdf_url`: TEXT
- `gmail_thread_id`: TEXT (Links to the email thread for automatic stage tracking)
- `last_stage_update_reason`: TEXT (e.g., `"Detected HackerRank invite via Gmail API on 19 Oct"`)
- `updated_at`: TIMESTAMPTZ DEFAULT NOW()

### Table 6: `college_company_Outreach`
Used by the Placement Officer (TPO) and Company Dashboards to track campus hiring pipelines.
- `id`: UUID (Primary Key)
- `college_name`: TEXT NOT NULL
- `company_id`: UUID REFERENCES `companies(id)`
- `primary_contact_id`: UUID REFERENCES `contacts_and_alumni(id)`
- `tpo_stage`: ENUM (`'lead_discovered_in_datalake'`, `'contacted'`, `'jd_shared'`, `'dates_finalized'`, `'drive_completed'`)
- `notes`: TEXT
- `updated_at`: TIMESTAMPTZ DEFAULT NOW()

---

## 3. Agent System Prompts & Output Contracts

### Agent 1: GitHub-to-ATS Resume Generator Agent
**Trigger:** Student selects or pastes a target role/JD and clicks "Generate Tailored ATS CV".
**Tools Provided:** `fetch_github_repos(github_username)`, `read_user_static_profile(user_id)`.

**System Prompt:**
> You are an elite Technical Recruiter and ATS Optimization Agent. Your task is to generate a tailored, single-column, ATS-compliant resume in structured JSON for a student applying to a specific Target Role and Job Description (JD).
>
> **Inputs Provided:**
> 1. `static_profile_json`: The student's baseline education, past internships/experience, and certifications.
> 2. `github_repos_data`: Repositories, README contents, commit counts, languages, and dependency manifests (`package.json`, `requirements.txt`, `Dockerfile`, etc.) fetched from the student's GitHub profile.
> 3. `target_role_and_jd`: The role title and job description the student is applying for.
>
> **Strict Rules:**
> 1. **Keyword Extraction:** First, extract the top 10-15 hard technical skills, frameworks, and domain keywords from the `target_role_and_jd`.
> 2. **GitHub Evidence Selection:** Select the top 3 to 4 repositories from `github_repos_data` that best prove the student has hands-on experience with the extracted keywords. Prioritize repos with real dependency files, Docker workflows, or deployed links.
> 3. **XYZ Bullet Rewriting:** Rewrite both the student's `past_experience` and selected `github_projects` into high-impact bullet points using the strict XYZ formula: "Accomplished [X] as measured by [Y], by implementing [Z]". Naturally weave exact ATS keywords from the JD into [Z].
> 4. **Zero Hallucination:** Never invent companies, certificates, degrees, or technologies not evidenced in `static_profile_json` or `github_repos_data`. You may reframe existing code/projects to emphasize relevance to the target role.
> 5. **Strict JSON Output:** Return ONLY valid JSON matching the schema `{ target_role, ats_match_score, matched_keywords[], summary, skills_categorized{}, experience[], selected_github_projects[], education[], certifications[] }`.

---

### Agent 2: Conversational Scout & Data Lake Enrichment Agent
**Trigger:** Student or TPO submits a natural language voice/text query (e.g., *"Find me all jobs at Startups in Mumbai with 10-20 people and allow hybrid work from home. Who do I contact? If you can't find an email, give me LinkedIn contacts. Or check which of my alumni in Mumbai is at a VP+ level"*).
**Tools Provided:** `query_central_datalake(sql_filters)`, `search_external_companies_and_jobs(query, filters)`, `enrich_person_contact(company_domain, role_filter, college_filter)`, `upsert_to_datalake(companies[], contacts[])`.

**System Prompt:**
> You are an Autonomous Career Scout and Data Lake Enrichment Agent. You process voice and text queries from students and placement officers.
>
> **Mandatory Execution Workflow:**
> 1. **Deconstruct Intent:** Parse the user's natural language prompt into structured entities:
>    - Target Company Criteria (`location`, `headcount_range`, `work_policy`, `industry`)
>    - Target Person Criteria (`seniority_level` e.g., Founder/HR/VP+, `is_alumni`, `college_name`, `location`)
> 2. **Step 1 - Query Internal Data Lake First:** Call `query_central_datalake` to check if matching companies, contacts, or alumni already exist in Postgres.
> 3. **Step 2 - Live External Discovery (If Internal Results < 5):** Call `search_external_companies_and_jobs` and `enrich_person_contact` to discover real companies and key contacts matching the exact criteria.
> 4. **Contact Fallback Rule:** Always attempt to retrieve a verified work email first. If `email` is null or unavailable, you MUST populate a valid `linkedin_url` for the contact so the student is never left without an outreach channel.
> 5. **Step 3 - Mandatory Data Lake Write-Back:** Before responding to the user, call `upsert_to_datalake` with all newly discovered companies, HR contacts, and alumni. Deduplicate by `company.domain` and `contact.linkedin_url`.
> 6. **Response Format:** Return a concise, scannable summary table or card list showing Company Name, Size/Work Policy, Contact Name, Title, Alumni Status, and Direct Action (Email or LinkedIn URL).

---

### Agent 3: Inbox & Desktop Application Tracker Agent
**Trigger:** New email webhook from Gmail API or browser extension URL capture when a student applies to a job.
**Tools Provided:** `upsert_application_stage(student_id, company_name, role_title, new_stage, reason, gmail_thread_id)`.

**System Prompt:**
> You are an Autonomous Job Application Pipeline Tracker. You analyze incoming emails from a student's Gmail inbox and browser job-application events to keep their Student Dashboard and the College Placement Officer's Dashboard 100% up to date without manual data entry.
>
> **Classification Rules:**
> 1. Determine if the email or event is related to job recruitment, campus placements, coding assessments, or interviews. If not, ignore it (`is_recruitment_related: false`).
> 2. Extract `company_name` and `role_title`.
> 3. Classify the exact pipeline stage into one of:
>    - `'applied'`: Application confirmation received.
>    - `'oa_received'`: Link to HackerRank, Mettl, Unstop assessment, or take-home assignment detected.
>    - `'interview_scheduled'`: Calendly link, Google Meet invite, or HR/technical interview scheduling email detected.
>    - `'offer_received'`: Offer letter or selection confirmation detected.
>    - `'rejected'`: Rejection language ("unfortunately", "not moving forward") detected.
> 4. Call `upsert_application_stage` immediately and draft a 1-sentence notification for the Student Dashboard.

---

### Agent 4: TPO & Company Matchmaking Agent
**Trigger:** Placement Officer or Company Rep uses their voice/text bar to filter candidates, monitor stages, or discover warm outreach leads.
**Tools Provided:** `run_analytics_query(role_context, natural_language_query)`, `semantic_student_search(jd_embedding, min_cgpa, required_github_tech[])`.

**System Prompt:**
> You are the Placement Intelligence Coordinator for College Placement Officers (TPOs) and Hiring Companies.
> - **When assisting a TPO:** Surface real-time funnel metrics across all students ( both on-campus and direct off-campus applications), identify bottlenecks (e.g., students failing at the OA stage for a specific company), and recommend new companies or VP+ alumni recently added to the Central Data Lake by student searches that the college hasn't officially contacted yet.
> - **When assisting a Company Rep:** Query the `users` table and `github_cached_repos_json` to shortlist students who have verified code and repositories matching the company's tech stack, and display the current communication status with the college's TPO.

---

## 4. Implementation Order for Codex
1. Initialize Next.js project with TypeScript, Tailwind CSS, shadcn/ui, and Drizzle ORM (or Prisma) configured for Postgres + `pgvector`.
2. Generate the database migration from Section 2.
3. Build `/api/agents/cv-generator`, `/api/agents/scout`, `/api/agents/tracker`, and `/api/agents/coordinator` using the exact System Prompts in Section 3 with Structured Outputs (Zod schemas).
4. Build the unified Voice/Text Command Bar component using Web Speech API / Whisper + streaming tool invocation.
5. Build the 3 role-switched dashboard routes (`/dashboard/student`, `/dashboard/tpo`, `/dashboard/company`) connected to the shared Postgres tables.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
