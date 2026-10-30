# Scout web search providers

The site uses DeepSeek Search and Fetch for public company, contact and alumni discovery. Pure and combined Scout share the same adapter. Jooble remains the job-listings source; the separate optional SerpApi Google Jobs integration is unchanged.

```dotenv
SCOUT_SEARCH_PROVIDER=deepseek
DEEPSEEK_API_KEY=<set privately on the server>
DEEPSEEK_MODEL=deepseek-flash
```

Keys belong only in ignored server environment files and sensitive production settings. Serper and Firecrawl remain explicit alternatives with `SCOUT_SEARCH_PROVIDER=serper` / `SERPER_API_KEY` or `firecrawl` / `FIRECRAWL_API_KEY`. No missing key, quota error or invalid response triggers another provider. `npm run setup:check` reports configuration without displaying credentials.

## Requests and evidence

- Each uncached retrieval calls the fixed DeepSeek `/v1/tools/search` endpoint with `need_content:true`. Actual returned page content becomes bounded source evidence. Only pages missing raw content require `/v1/tools/fetch`, for at most five or ten unique URLs. Generated search summaries and snippets are excluded. See the official [Search and Fetch guide](https://api-docs.deepseek.com/guides/search/).
- Search accepts at most 128 characters. Longer queries receive one bounded structured DeepSeek rewrite rather than arbitrary truncation. Scout retains the full original criteria for validation and final saved matching. Short queries add no rewrite call.
- The API exposes ranked result counts rather than page numbers. The graph's second result window requests up to twice the result count and slices the next window; it sends no unsupported pagination parameter. Existing graph search, contact, employer and write ceilings remain.
- Fetch concurrency is capped at two. URLs must pass the existing public-host/protocol/credential checks. Provider requests reject redirects, bound response bytes and enforce timeouts during both requests and body reads. Fetched evidence is capped at 25,000 characters per source. Source text remains untrusted data.
- Search/Fetch authentication, balance and quota failures stop with safe errors, without retries or upstream response bodies. A Fetch target blocked by site policy (403) or unavailable (404) may be skipped when another page succeeds; all failed fetches are an error. Empty search results remain empty.
- The original source and contact evidence validation still runs. Every accepted external discovery must be written to Postgres before final results are read back. Missing criteria remain unknown or excluded; a failed write cannot return unsaved success.

## Cache and cost

Successful public evidence batches, including empty search results, are cached for 15 minutes in a bounded 100-entry server-worker cache. Concurrent duplicate queries share one pending request. Returned documents are cloned, failures are removed, and hashes separate provider/key/query/result-window settings. Cold starts and separate workers have separate caches.

This cache stores public documents, not sessions, private profiles, final answers or database writes. Every invocation still checks account scope, queries the lake, validates evidence and completes required write-back. Alumni discovery retains its existing live-search behavior and exact-college matching. Saved-only questions remain local.

DeepSeek model, Search and Fetch calls use the API account's balance. There is no automatic top-up or plan upgrade. See current [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing/). A five-page cache miss uses one Search plus zero to five Fetch calls, depending on missing raw content; a long-query rewrite adds one model request. Repeating the exact retrieval in the same warm cache adds no provider request. On 25 October, a live public-documentation check returned five raw pages with one Search and zero Fetch calls.

## Verification

Adapter tests cover actual LangChain request transport, key/provider selection, safe public URLs, generated-summary exclusion, query rewriting, result windows, unavailable pages, fatal quota errors and cache reuse. Existing workflow tests enforce mandatory write-back and account isolation. A live public-documentation check returned five fetched pages with six provider requests; its repeated query made zero additional requests. Synthetic CV, Scout and dashboard checks use no real person's private data.
