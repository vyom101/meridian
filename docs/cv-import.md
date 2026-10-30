# CV import on onboarding

At `/onboarding`, **Fill from CV** is optional. Select a PDF or DOCX, read the Groq consent and fill the form. The import does not save the profile. Review every section, correct missing dates and use the existing **Save profile & open workspace** action. Manual entry continues to work without a file or import consent.

## File handling and privacy

- PDF.js and a small DOCX ZIP/XML reader run in the browser and load only when import is selected. The original file is never uploaded or saved by this app.
- Up to 5 MB, 10 PDF pages and 10,000 extracted characters are supported. Content above the text budget is rejected with recovery instructions rather than silently truncated. Images/scanned PDFs need a text-based copy or manual entry; paid OCR is not used.
- PDF text and public annotation links are read without executing PDF actions. DOCX body, header/footer text and referenced hyperlinks are read; images, macros and unrelated ZIP entries are unused. XML entity declarations, oversized selected ZIP entries and malformed formats are rejected. Links are not followed.
- After consent, plain text is posted to the authenticated student-only `/api/workspace/profile/import` endpoint and analyzed by Groq. No file name, OAuth credential, account identifier or stored profile is sent to the model. The text may itself contain personal information from the CV. Review [Groq's data controls](https://console.groq.com/docs/your-data) for provider retention and account settings.
- The app does not persist the original CV, extracted text or import response. Request/model tracing is not enabled. Only reviewed fields are saved through the existing profile-save action. Operational usage records contain a student ID, attempt count and timestamps.

## Mapping and review

Imported fields cover name, college, graduation year, CGPA, GitHub/LinkedIn profiles, skills, education, employment/internships and certificates. The Google sign-in email, account role and college-sharing choice are outside the extraction schema.

Existing nonempty scalar fields remain intact, missing fields inside matching entries are filled, and new entries/skills are appended without duplicate identities. The import can be undone immediately; making a later manual edit removes Undo so it cannot overwrite that edit. The importer checks literal facts and links against source text, requires an education-specific source passage for graduation years, converts evidenced month dates, and leaves missing or ambiguous values blank. Year-only dates do not become January. CGPA must be explicitly on a scale of 10. Missing end dates do not imply a current role. Semantic association is still model-based and needs student review; these checks do not prove that a CV's claims are true.

## Cost controls

The importer uses one LangChain structured-output request, at most 3,072 billed completion tokens, no automatic retries, tools, web search, storage service or paid-provider fallback. The default is Groq's `openai/gpt-oss-20b`; `GROQ_IMPORT_MODEL` can explicitly override it. Server-side usage is limited to one attempt per minute and five per rolling hour per student, including failed provider attempts. The counter is transactionally protected across serverless replicas. Apply migration `0008_cv_import_budget.sql` before enabling the feature.

Groq Free has no usage charge within its quotas. For a paid Developer account, the published model rate checked on 22 October 2026 is **$0.075 per million input tokens and $0.30 per million output tokens**. A worked example of 3,000 input tokens (CV, instructions and schema combined) plus 2,000 total billed output tokens costs **$0.000825 per CV**, or **$0.825 for 1,000 CVs**. Actual usage includes any billable reasoning tokens and varies with document length. Taxes and hosting are separate. This estimate covers extracting fields from already-read text, not image OCR. Sources: [model pricing](https://console.groq.com/docs/model/openai/gpt-oss-20b), [billing](https://console.groq.com/docs/billing-faqs), [quotas](https://console.groq.com/docs/rate-limits).

## Verification

Automated tests exercise actual PDF/DOCX parsing, hidden hyperlinks, archive expansion limits, scanned/oversized files, draft mapping, preservation of edits/consent, the existing save contract, authenticated/origin boundaries, one actual LangChain request over a scripted transport and persistent PostgreSQL usage limits. A live Groq smoke test using a synthetic test CV returned all expected sections in one successful request. No real person's CV was used in that smoke test. Live browser observation remains unavailable; a user's own file upload is a separate acceptance check.
