# Placement

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Students managing campus and direct applications; college placement officers monitoring their cohort and company outreach; company representatives managing applicants and campus relationships.

## Product Purpose

Reduce placement busywork through shared application tracking, evidence-based resumes, conversational discovery, and a central company/contact data lake. AGENTS.md is the source of the product requirements.

## Capabilities and Constraints

One Next.js App Router application using TypeScript, Tailwind, Drizzle, PostgreSQL, and pgvector. Each dashboard has the shared voice/text command bar. Existing CV, Scout, and Gmail tracking services perform agent work. Every external Scout discovery must be saved before its result is returned.

Google sign-in and profile/college-sharing screens are implemented. New identities become students; TPO/company access requires an administrator invitation and stored grants. Job discovery uses Jooble India with SerpApi fallback and public employer feeds. Student applications, stages and reviewed CVs persist in PostgreSQL. Every discovered listing is saved before it is returned. Manually pasted JDs stay private; TPO access requires explicit college sharing, and companies see submitted applicants only.

Student matches check explicit experience/graduation criteria and explain saved profile/GitHub skill evidence. Unknown requirements remain visible. Private application workspaces retain the saved role description, dates/timezone, notes, contacts and append-only stage history. Students review/edit resumes, save immutable versions, export local-font A4 PDFs and explicitly identify the version submitted. Keyword coverage is a literal text heuristic, not an employer ATS score. Deterministic checks cannot verify the meaning of every claim; students acknowledge flagged wording before saving.

Normal use requires configured credentials and has no fictional-account fallback. Fictional previews require an explicit development flag and are disabled in production. Live credentials, Google/hosted database deployment and separate Gmail consent/watch setup remain external configuration. Do not imply a connected inbox or application submission from opening a URL.

## Evidence on Hand

AGENTS.md; README.md; existing database schema and migrations; src/db/seed/fixtures.ts with fictional people, organizations, jobs, applications, and outreach. The user authorized a complete replacement of the earlier visual identity. The current implementation uses the Placement name, a directional arrow mark, condensed Anton display type, Manrope working text, paper, ink, lime and lilac. DESIGN.md describes the implemented system. There are no customer testimonials or verified outcome claims.

## Product Principles

- Make the next useful action clear.
- Show applications from campus and direct channels together.
- Keep agent actions and their evidence understandable.
- Preserve private data boundaries and identify preview data honestly.
