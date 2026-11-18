# AI providers and workflow routing

Live voice transcription is a separate opt-in Groq Whisper path using `GROQ_API_KEY`; it does not use the chat model. See [voice transcription](voice-transcription.md) for recording consent, quotas, cancellation and data handling.

The configured site uses DeepSeek for CV generation, career Scout, dashboard assistance, combined Scout and Gmail application tracking. CV import (filling the profile from an uploaded resume) uses Groq. Every agent retains LangChain/LangGraph, the existing prompts, account checks and server-side evidence validation.

```text
AI_PROVIDER=deepseek
AI_CV_PROVIDER=deepseek
AI_SCOUT_PROVIDER=deepseek
AI_DASHBOARD_PROVIDER=deepseek
AI_TRACKER_PROVIDER=groq
AI_IMPORT_PROVIDER=groq
DEEPSEEK_API_KEY=<set privately>
DEEPSEEK_MODEL=deepseek-flash
GROQ_API_KEY=<set privately>
GROQ_MODEL=openai/gpt-oss-20b
SCOUT_SEARCH_PROVIDER=deepseek
```

Per-purpose `AI_*_PROVIDER` settings take precedence over the global provider. With global DeepSeek, only import defaults to Groq. The onboarding CV importer additionally pins its separately consented Groq destination. Provider-specific model overrides include `DEEPSEEK_CV_MODEL`, `DEEPSEEK_SCOUT_MODEL`, `DEEPSEEK_DASHBOARD_MODEL`, `DEEPSEEK_TRACKER_MODEL` and `GROQ_IMPORT_MODEL`. An explicit OpenAI adapter remains available. Missing keys, invalid output or unavailable quota never trigger another provider automatically.

The current DeepSeek default is `deepseek-flash` (V4.1 Flash), with low reasoning effort and a minimum combined output allowance of 8,192 tokens for reasoning plus JSON. It uses the fixed DeepSeek Responses endpoint and JSON Schema, followed by the original Zod and grounding checks. Unsupported transport annotations such as URL `format: uri` are removed; local URL validation remains mandatory. Trusted developer instructions are combined with system instructions because DeepSeek treats developer roles as user roles. Locally executed bound tools still run through LangChain; their complete results are projected as evidence data for DeepSeek because these local steps have no model reasoning turn to replay. Requests use no stored conversation, previous-response reference or tracing. Private workflow calls carry a hash of the authenticated account ID; permissions still come from server-side account checks, never the provider tag. See the official [Responses API](https://api-docs.deepseek.com/guides/responses_api/) and [model pricing](https://api-docs.deepseek.com/quick_start/pricing/), verified 25 October 2026. DeepSeek model, Search and Fetch calls use the API account's balance; no subscription or balance top-up is performed by the app.

Groq Free has request and token limits. It is suitable for a small reviewer demo, rather than a promise of unlimited production capacity. See the current [Free limits](https://console.groq.com/docs/rate-limits) and [billing rules](https://console.groq.com/docs/billing-faqs). The app does not add payment methods, upgrade plans, or bypass provider limits.

ChatGroq uses strict JSON output plus the original server-side Zod checks. Unsupported provider schema annotations are removed only from the transport schema. Invalid URLs, emails, altered tool arguments, unsupported evidence and incomplete responses are still rejected before persistence.

## Agent cost efficiency

The graphs execute steps with an already-fixed tool name and server-bound arguments locally through `executeBoundTool`. These steps still use real LangChain tools, Zod validation, one execution per invocation, and paired tool-call/result messages where the next model needs the evidence. They no longer spend a provider request asking a model to copy those arguments. This follows LangGraph's distinction between [predefined workflows and model-directed decisions](https://docs.langchain.com/oss/javascript/langgraph/workflows-agents).

Model-driven intent parsing, JD keyword extraction, source extraction, inbox classification, and resume generation retain their configured models and original system prompts. CV generation sends the complete profile and a bounded model-only GitHub projection. Repository evidence up to 8,000 UTF-8 bytes is unchanged; larger batches select up to four relevant repositories with keyword-focused README/manifest excerpts, while retaining at least three when available. Complete fetched/cached sources remain unchanged and authoritative for server grounding. Search results are still validated and saved before Scout can respond; write failures still stop the graph. Dashboard queries and tracker writes retain their service-level account and evidence checks.

The 24 October tool-efficiency update adds three request/payload savings:

- The six exact built-in saved-data dashboard prompts use validated role-specific intents and **zero model requests**. Authorization and fresh scoped data loading still happen first; additional wording, filters and all other commands retain model interpretation.
- Repeating the same CV target within a warm worker's 15-minute keyword cache uses **one model request instead of two**, before any permitted draft correction. Only validated JD keywords are reused. The bounded 100-entry cache hashes the account, exact role/JD, provider/model/credential namespace and prompt version, clones results, deduplicates concurrent extraction and removes failures. No raw JD, credential, profile or resume is stored in this cache. Every run still checks the current profile, validates repository evidence, completes required writes, generates a fresh CV and performs grounding. A cold worker or changed input/configuration extracts keywords again.
- Groq structured schemas share repeated constraint-identical subtrees through `$defs`/`$ref`, which [Groq supports](https://console.groq.com/docs/structured-outputs). Schemas shrink only when references save serialized space; existing reference/scoping schemas retain the preceding adaptation. Original Zod validation and output budgets remain unchanged. Tool continuation IDs are also shorter and retain per-worker correlation; they do not identify accounts.

Measured schema payloads: Scout discovery **2,611 → 2,470 bytes**; the static CV schema **3,172 → 2,975 bytes**. Small intent/classification schemas remained unchanged. One pair of live Groq requests with the same synthetic empty Scout task reported **886 → 860 input tokens**; both results validated. This demonstrates 26 fewer input tokens for that check, not an overall workload percentage. No real person's data was used. Completion lengths differed, so output-token savings are not claimed.

For successful runs without provider rate-limit retries or draft correction:

| Flow | Previous provider requests | Current provider requests |
| --- | ---: | ---: |
| CV: keywords, profile, GitHub, resume | 4 | 2 |
| Recruitment email: classification and stage update | 2 | 1 |
| Free-form saved-data dashboard command: intent and query | 2 | 1 |
| Scout with sufficient internal results | 2 | 1 |
| Scout: empty lake, one discovery extraction/write and an empty enrichment search | 6 | 2 |

Scout's total varies with discoveries and enrichment. Its current model requests are intent parsing plus one extraction per nonempty source batch. Parent dashboard routing and combined-search planning can add their own intent requests. External discovery credits and fresh database reads/writes remain tied to the existing workflow; this optimization removes LLM overhead around them.

The CV generation schema also constrains the exact target role, saved experience count, available project count, XYZ bullet format, and supported extracted JD keyword spellings. Equivalent keyword casing and aliases are compared canonically. For sparse JDs, the generation contract gives the exact intersection of extracted JD terms and evidenced technologies; the matched-keyword array cannot exceed that intersection's size (or 15). It does not invite the model to fill the list with unrelated profile skills. Final source checks and server-side coverage recalculation remain required. One additional generation request is allowed if a draft fails structured output or source grounding, after both bound evidence tools have completed. It reuses the same memoized evidence without another GitHub fetch/cache write. The corrected draft must pass the same full-source checks; repeated failures stop. No fallback draft is saved automatically.

Private CV inputs and repository-cache writes are bound to the authenticated student ID. A GitHub username identifies public repository evidence and is not a private account identity: two students may enter the same public username without sharing their saved profiles or cache records. The keyword cache also separates student IDs. Store and command tests cover these boundaries.

CV errors distinguish oversized input, temporary provider rate limits, rejected credentials, and invalid drafts. Only stable status/code/retry metadata is interpreted; raw provider errors and rejected drafts never appear in user-facing messages. An unusually long profile or JD can still exceed the provider limit even with bounded repository evidence.

`tests/agent-cost.test.ts` exercises the real LangGraph/model adapters over a local HTTP transport and checks request counts, complete evidence, tool side effects and write-back order. `tests/ai-provider.test.ts` also verifies the locally executed CV tool history and compact schema are transported correctly to Groq. These tests establish request savings; the separate synthetic live check above establishes its input-token count. Overall billed token and credit savings depend on provider pricing, cache hits and workload and have not been measured.

On Groq and DeepSeek, Scout sends source excerpts totaling at most 6,000 characters to extraction. Full fetched documents remain authoritative for grounding. DeepSeek keeps the same schemas and model, with an 8,192-token combined reasoning/JSON minimum. The maximum allowance is not automatic usage: billing reflects tokens actually generated. Live 1,024- and 4,096-token allowances exhausted reasoning before JSON, so the extra headroom avoids failed calls and manual retries. Intermediate provider responses remain bounded to 64 KB. Server-controlled stages are explicitly identified to avoid redundant workflow planning. Source selection prioritizes published contact links and relevant employer facts; omitted text is not treated as evidence. If explicitly configured on Groq, Scout and CV requests may follow up to three provider-directed quota resets within one 75-second deadline (at most four transport attempts). The wait uses the larger of rounded `retry-after` and precise token-reset headers, with a 250ms safety margin; a known exhausted daily request allowance uses its own reset. Response time counts against the deadline. Larger waits, missing/malformed recovery instructions and repeated failures are reported without another provider call. The existing SDK abort signal and 105-second timeout remain. Inbox, dashboard and import calls fail promptly so a mailbox lease cannot expire during an automatic wait. See [Groq's rate-limit header meanings](https://console.groq.com/docs/rate-limits).

Email text is analyzed only after the student grants separate Gmail consent. Review [Groq's data controls](https://console.groq.com/docs/your-data) when preparing access for real users. The app does not persist complete email bodies or enable model tracing.

Configuration was checked against the official [LangChain integration](https://docs.langchain.com/oss/javascript/integrations/chat/groq) and [Groq structured-output documentation](https://console.groq.com/docs/structured-outputs) on 22 October 2026.
