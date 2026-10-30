# Company discovery

Company-only requests such as `Find hybrid startups in Mumbai` use a bounded company-first Scout branch. Alumni, explicit contact requests, and combined job/contact searches keep their separate graph paths.

Current result behavior: [unverified public web leads](unverified-scout-results.md) are shown separately when evidence checks cannot finish or no exact result is established. They are labelled explicitly; confirmed data-lake records retain normal validation and write-back.

The old broad search often returned only generic directory landing pages. Its snippets did not identify individual companies, so strict extraction correctly returned nothing. The new branch first retrieves company-specific profiles, then resolves named employers' official websites. It never requires an official domain before collecting a sourced company name.

## Search and validation

- Query the lake first, including saved company evidence containing the requested city and work arrangement. Evidence-term SQL uses bound parameters, not generated SQL. These are candidates; the final assessment still requires company-specific supporting evidence.
- Retrieve ten search hits. Wellfound's explicit individual-company headings can supply names without an AI call. Other formats use a small structured shortlist. Up to two retrieval queries and four named-company identity lookups run, at most six public searches in total. The configured search provider's bounded public-source cache applies.
- Only the company's published official domain may become its deduplication key. Details use a bounded structured response. Unknown headquarters, size, industry and work policy remain unknown. Exact company-specific page excerpts can preserve literal title/metadata evidence; model-reordered quotations are never saved as if they were literal.
- Validate company fields with the existing evidence validator, then save companies and public evidence transactionally. Final responses are assembled only from database rereads. No contact, email, job posting or student account is fabricated.
- A generic city request can match a published local opportunity, such as `Mumbai (Hybrid)`, even if the employer's headquarters is elsewhere. The result explains that basis and retains the real headquarters. An explicit headquarters request still requires matching headquarters evidence. Company headings and recommendation-section boundaries prevent a suggested employer's job from supplying another employer's match facts. A site-wide startup label or hybrid cloud technology is insufficient.
- Companies missing required facts appear separately as saved leads needing review. They are not counted as verified matches. Known conflicting criteria are excluded. Explicit numeric size ranges remain exact.
- If a search provider is unavailable, saved evidence is still reread and assessed. Previously discovered opportunities remain reusable even when their local role differs from headquarters or the company-wide policy is unknown. A write failure never returns an unsaved result.

There is no new database migration, scraping service, paid fallback, subscription or automatic outreach. Public search snippets are indexed excerpts; this flow does not promise an exhaustive list or that every previously indexed opening remains available.

## Combined jobs and contact grounding, 26 October 2026

Contact-required and combined searches now apply the same company-field grounding before the original complete batch validator. A partly sourced company with an unsupported optional industry label no longer rejects every otherwise verified company. Nonverbatim company quotes are removed; completely fabricated company citations retain the original hard rejection. Unknown optional fields stay null/empty, and unproved company identities cannot be saved.

Contacts still pass the unchanged original validator, including employment, published personal LinkedIn, any claimed work email, location, seniority and alumni evidence. A guessed email is rejected, not silently accepted as a fallback. Every accepted company/contact/evidence batch commits before the final saved read; failed writes remain errors. No additional model request, retry, provider or schema migration was introduced.

## Live verification, 23 October 2026

A backend run for the existing Google student saved Qonfido and its published sources. Its public company profile gives Bengaluru headquarters, while its company-specific careers excerpt describes a Fintech Startup role in Mumbai (Hybrid). The returned card explicitly says `Published hybrid opportunity in Mumbai; headquarters: Bengaluru.` Another company identity was saved but excluded from verified results because its facts did not establish every requested criterion. No employer or contact was seeded to force a result.

A second backend check deliberately made external discovery unavailable and returned the same Qonfido card from saved evidence with one already-saved match and zero new matches. This used real saved company evidence, no live browser observation and no mailbox access. Ignored diagnostic files: `tmp/startup-live-evidence.json` and `tmp/company-reuse-evidence.json`.
