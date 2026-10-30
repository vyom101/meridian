# Candidate matching and placement intelligence

## Using the features

In a signed-in TPO or company workspace, open **Match candidates to a role**, select a saved shared role, and optionally require a minimum CGPA or GitHub technologies. Choose **Rank candidates**. The first request prepares the job and up to 20 uncached candidate profiles; use **Prepare next batch** when the report shows pending preparation. The command bar supports `Rank candidates for <saved role title>` and can retain an explicit minimum CGPA, required skills and repository-only requirements.

TPOs see only students at their exact saved college with current college-sharing consent. Companies rank only students with submitted applications to the selected role. Saved-only applications, other employers' roles and privately pasted applicant descriptions cannot broaden this pool. Existing candidate/application filters remain available. Unsupported command constraints produce an explanation rather than silently returning a broader answer.

The result shows raw cosine similarity, exact saved skill evidence, missing keyword evidence, project links and eligibility caveats. Similarity measures textual relatedness; it is not hiring probability, demonstrated proficiency, an employer ATS result or a reason to exclude a person automatically. Review candidates and employer requirements before making decisions.

**Placement insights** loads current authorized counts, observed assessment transitions and next steps. Ask `Show placement insights` in the shared command bar for the same report. Insights cover the authorized workspace; subset filters belong in the existing application views.

## Local model, cache and cost

- The server runs Apache-2.0 `Xenova/all-MiniLM-L6-v2`, immutable revision `751bff37182d3f1213fa05d7196b954e230abad9`, through pinned Transformers.js 4.3.1 / ONNX on CPU. There is no embedding API key or paid-provider fallback.
- Input contains the shared job description or saved profile skills and public GitHub project summaries/technologies. Names, emails, private CVs, notes and mailbox contents are excluded. Model asset downloads use the fixed public model URL; input text is inferred inside the app process.
- Each document is bounded to 12,000 characters, 12 projects and eight overlapping tokenizer chunks. Truncated input is labelled. At most 200 authorized candidates are scanned and 20 uncached profiles prepared per request; incomplete pools remain labelled partial.
- Native 384-dimensional vectors are normalized and zero-padded into the existing `vector(1536)` columns. This preserves cosine similarity. Migration `0009_candidate_embedding_metadata` adds model, revision/input fingerprint, dimensions, truncation and generation-time metadata. Legacy vectors without compatible metadata are ignored.
- Source changes invalidate their cached vector. Cache writes recheck current authorization and content after locking. Final ranking rechecks scope and fingerprints. Revoked sharing or a changed workspace grant cannot reuse earlier access.
- Warm requests reuse database vectors. A cold process downloads model assets to its temporary directory; temporary files and the model instance may disappear when a hosting instance is recycled. No assets are baked into a public client bundle.

There is **no per-embedding API charge**. Existing hosting CPU/memory, model-download transfer and PostgreSQL storage still count toward the chosen services' allowances. This is not a guarantee of unlimited free hosting. There is no automatic paid fallback or recurring inference task.

## How insights are calculated

- Current funnel counts are current states, separate from historical conversion observations.
- Assessment observations require a recorded entry into OA in the last 90 days. Progression means a later interview or offer. Only rejection directly from OA, without prior progression, counts as rejection at that step. Unresolved applications are excluded from the rate denominator.
- Legacy baselines, backward corrections, inconsistent transitions, out-of-order/future timestamps and state/history mismatches do not establish a conversion. Duplicate/self transitions do not double-count.
- Assessment support is suggested only with at least five resolved observations, at least three direct rejections and progression strictly below 40%. This suggests a conversation about support; it cannot establish why a candidate was rejected.
- Active applications without an update for 14 days can prompt a status check. Open campus drives closing within seven days show the saved timezone and CGPA/year criteria. If application coverage is capped, the report omits any claim about how many students have not submitted.
- TPOs can see up to five uncontacted company leads and five VP/CXO alumni introductions from their college, backed by saved public source links checked within 180 days. A saved lead does not establish current hiring, a partnership or willingness to refer. Nothing is sent automatically.
- Analytics use up to 500 recent applications and 20,000 minimal stage events. Application truncation is labelled. Event overflow disables historical conversion calculations instead of treating a partial history as complete. Private email reasons and CVs are not loaded into the analytics result. Workspace identity and contributing private-record access are rechecked before returning.

## Setup and verification

Use the existing PostgreSQL/pgvector database and apply the checked-in migrations through `npm run db:migrate`; use a direct migration URL for pooled providers. No new provider credential is required. The matching and command endpoints run in the Node.js runtime with a 120-second maximum duration. A model initialization failure returns a clear unavailable state; manual candidate filters remain usable.

`npm run embeddings:check` downloads fixed public model assets if necessary and checks actual inference on three fixed synthetic texts. It never opens a database or reads user data. The normal test suite uses isolated PostgreSQL/pgvector and controlled vectors; it makes no live model or account requests.

Local synthetic inference verified 384 dimensions and similarity 0.71759 for a related frontend profile versus -0.02453 for an unrelated profile. A cached-asset Windows initialization took about 5.6 seconds; these measurements are illustrative, not a hosted latency guarantee. Verify initialization and authorized end-to-end behavior on your own deployment.

The 27 October production release is Ready at the canonical app URL. Its Linux/x64 Node 22.23.4 build also passed this real synthetic inference check: initialization 2,175 ms, total 2,197 ms, resident memory 298 MiB, with the same meaningful ordering. All 398 frozen deployed file identities were verified. Full isolated verification passed 110 files / 1,097 tests, TypeScript, lint and build; migration 0009 is applied on hosted Neon. A consenting real-account TPO/company walkthrough and authenticated hosted-function latency measurement remain pending. These limits are separate from the successful build-host model check.
