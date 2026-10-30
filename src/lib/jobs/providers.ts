import { z } from "zod";
import { publicHttpsUrl, jobFeedSchema, jobSearchSchema, joobleMarkets, readJoobleCountry, type JoobleCountry } from "./config";
import { JobsError, sourceLabel, type DiscoveredJob, type JobBatch, type JobFeed, type JobSearch, type SearchProvider } from "./types";

const MAX_BYTES = 8_000_000;
const MAX_JOBS = 1000;
const text = z.string().trim().min(1).max(200_000);
const title = z.string().trim().min(1).max(300);
const optionalLocation = z.string().trim().max(500).nullish();
const externalId = z.union([z.string().trim().min(1).max(2000), z.number().int().nonnegative()]).transform(String);
const joobleId = z.union([z.string().trim().regex(/^-?\d{1,19}$/), z.number().int()]).transform(String)
  .refine((value) => BigInt(value) >= BigInt("-9223372036854775808") && BigInt(value) <= BigInt("9223372036854775807"), "Jooble ID must be a signed 64-bit integer.");
const record = z.record(z.string(), z.unknown());
export type JobFetch = (url: string, options?: RequestInit) => Promise<Response>;
class ProviderHttpError extends Error {
  constructor(readonly status: number) { super("Job provider HTTP failure"); }
}

function decodeEntities(value: string) {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity: string) => {
    if (!entity.startsWith("#")) return named[entity.toLowerCase()] ?? match;
    const point = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : " ";
  });
}
function plainText(value: string) {
  return decodeEntities(decodeEntities(value)).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n/g, "\n\n").trim();
}
function keywords(description: string) {
  return ["TypeScript", "JavaScript", "Python", "PostgreSQL", "React", "Next.js", "Node.js", "Java", "SQL", "Docker", "Kubernetes", "AWS", "Azure", "GCP", "Go", "Rust", "C++", "C#", "Django", "FastAPI", "GraphQL", "Redis", "MongoDB", "TensorFlow", "PyTorch"]
    .filter((word) => new RegExp(`(?:^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^a-z0-9])`, "i").test(description));
}
function ensureUnpaginated(payload: Record<string, unknown>) {
  for (const object of [payload, payload.meta]) if (object && typeof object === "object") {
    for (const key of ["next", "nextPage", "next_page", "nextCursor", "next_cursor", "hasMore", "has_more", "truncated"]) {
      if ((object as Record<string, unknown>)[key]) throw new Error("Incomplete feed");
    }
  }
}
function employerLink(value: string, feed: JobFeed) {
  const result = publicHttpsUrl(value);
  const host = new URL(result).hostname;
  const allowed = feed.provider === "ashby" ? ["jobs.ashbyhq.com"] : ["boards.greenhouse.io", "job-boards.greenhouse.io", "boards.eu.greenhouse.io", "job-boards.eu.greenhouse.io"];
  if (!allowed.includes(host) && host !== feed.domain && !host.endsWith(`.${feed.domain}`)) throw new Error("Unexpected employer link host");
  return result;
}
function baseJob(value: Omit<DiscoveredJob, "keywords">): DiscoveredJob {
  return { ...value, keywords: keywords(`${value.title}\n${value.description}`) };
}

export function normalizeAshby(value: unknown, feed: JobFeed): DiscoveredJob[] {
  const payload = z.object({ apiVersion: z.literal("1"), jobs: z.array(record).max(MAX_JOBS) }).passthrough().parse(value);
  ensureUnpaginated(payload);
  return payload.jobs.flatMap((value) => {
    if (value.isListed === false) return [];
    const row = z.object({ id: externalId.optional(), title, location: optionalLocation, isListed: z.literal(true), descriptionPlain: text.optional(), descriptionHtml: text.optional(), workplaceType: z.enum(["Remote", "Hybrid", "OnSite"]).nullish(), isRemote: z.boolean().optional(), jobUrl: z.string(), applyUrl: z.string() }).parse(value);
    const sourceUrl = employerLink(row.jobUrl, feed), applyUrl = employerLink(row.applyUrl, feed);
    const parts = new URL(sourceUrl).pathname.split("/").filter(Boolean);
    const id = row.id ?? parts.at(-1);
    if (!id || (new URL(sourceUrl).hostname === "jobs.ashbyhq.com" && (parts[0]?.toLowerCase() !== feed.board.toLowerCase() || parts[1] !== id))) throw new Error("Wrong board job");
    const description = row.descriptionPlain?.trim() || plainText(row.descriptionHtml ?? "");
    if (!description) throw new Error("Missing description");
    const policy = { Remote: "remote", Hybrid: "hybrid", OnSite: "onsite" } as const;
    return [baseJob({ externalId: id, title: row.title, companyName: feed.companyName, companyDomain: feed.domain, description, location: row.location || null, workPolicy: row.workplaceType ? policy[row.workplaceType] : row.isRemote === true ? "remote" : null, sourceUrl, applyUrl })];
  });
}

export function normalizeGreenhouse(value: unknown, feed: JobFeed): DiscoveredJob[] {
  const payload = z.object({ jobs: z.array(record).max(MAX_JOBS), meta: z.object({ total: z.number().int().nonnegative() }).passthrough() }).passthrough().parse(value);
  ensureUnpaginated(payload);
  if (payload.meta.total !== payload.jobs.length) throw new Error("Truncated board");
  return payload.jobs.flatMap((value) => {
    if (value.internal_job_id === null) return [];
    const row = z.object({ id: externalId, title, content: text, location: z.object({ name: optionalLocation }).nullish(), absolute_url: z.string() }).parse(value);
    const description = plainText(row.content), sourceUrl = employerLink(row.absolute_url, feed);
    if (!description) throw new Error("Missing description");
    return [baseJob({ externalId: row.id, title: row.title, companyName: feed.companyName, companyDomain: feed.domain, description, location: row.location?.name || null, workPolicy: null, sourceUrl, applyUrl: sourceUrl })];
  });
}

export function normalizeJooble(value: unknown): DiscoveredJob[] {
  const payload = z.object({ totalCount: z.number().int().nonnegative(), jobs: z.array(z.object({ id: joobleId, title, company: z.string().trim().min(1).max(160), location: optionalLocation, snippet: text, link: z.string() })).max(100) }).parse(value);
  return payload.jobs.map((row) => {
    const sourceUrl = publicHttpsUrl(row.link);
    return baseJob({ externalId: row.id, title: row.title, companyName: row.company, companyDomain: null, description: plainText(row.snippet), location: row.location || null, workPolicy: null, sourceUrl, applyUrl: sourceUrl });
  });
}

export function normalizeSerpApi(value: unknown): DiscoveredJob[] {
  const payload = z.object({ error: z.unknown().optional(), search_metadata: z.object({ status: z.string().optional() }).optional(), jobs_results: z.array(z.object({ job_id: externalId, title, company_name: z.string().trim().min(1).max(160), location: optionalLocation, description: text, share_link: z.string().optional(), apply_options: z.array(z.object({ link: z.string(), title: z.string().optional() })).max(50) })).max(100).optional() }).parse(value);
  if (payload.error || (payload.search_metadata?.status && payload.search_metadata.status !== "Success")) throw new Error("Search failed");
  if (!payload.jobs_results) throw new Error("Missing search results");
  return payload.jobs_results.map((row) => {
    let applyUrl: string | undefined;
    for (const option of row.apply_options) { try { applyUrl = publicHttpsUrl(option.link); break; } catch { /* Try the next published application link. */ } }
    if (!applyUrl) throw new Error("Missing public application link");
    let sourceUrl = applyUrl;
    if (row.share_link) { try { sourceUrl = publicHttpsUrl(row.share_link); } catch { /* Application URL still provides attribution. */ } }
    return baseJob({ externalId: row.job_id, title: row.title, companyName: row.company_name, companyDomain: null, description: row.description, location: row.location || null, workPolicy: null, applyUrl, sourceUrl });
  });
}

async function fetchJson(url: string, init: RequestInit, fetcher: JobFetch, preserveIds = false): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetcher(url, { ...init, cache: "no-store", redirect: "error", signal: controller.signal });
    if (!response.ok) { await response.body?.cancel(); throw new ProviderHttpError(response.status); }
    if (!/application\/(?:[\w.+-]*\+)?json/i.test(response.headers.get("content-type") ?? "") || Number(response.headers.get("content-length")) > MAX_BYTES || !response.body) throw new Error("Invalid feed response");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_BYTES) { await reader.cancel(); throw new Error("Feed response too large"); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)), preserveIds ? (key: string, value: unknown, context?: { source: string }) => {
      // Native JSON source text (Node 22) preserves 64-bit IDs before Number rounding.
      if (key === "id" && typeof value === "number" && context?.source && /^-?\d+$/.test(context.source)) return context.source;
      return value;
    } : undefined);
  } finally { clearTimeout(timer); }
}

export async function fetchEmployerFeed(value: JobFeed, fetcher: JobFetch = fetch): Promise<JobBatch> {
  const feed = jobFeedSchema.parse(value);
  try {
    const url = feed.provider === "ashby" ? `https://api.ashbyhq.com/posting-api/job-board/${feed.board}` : `https://boards-api.greenhouse.io/v1/boards/${feed.board}/jobs?content=true`;
    const payload = await fetchJson(url, { headers: { accept: "application/json" } }, fetcher);
    const jobs = feed.provider === "ashby" ? normalizeAshby(payload, feed) : normalizeGreenhouse(payload, feed);
    return { provider: feed.provider, board: feed.board, jobs, complete: true, fetchedAt: new Date() };
  } catch { throw new JobsError("JOB_FEED_UNAVAILABLE", `${sourceLabel(feed.provider)} (${feed.companyName}) could not refresh jobs. Saved jobs remain available.`, 502); }
}

export async function fetchSearchPage(provider: SearchProvider, value: JobSearch, key: string, fetcher: JobFetch = fetch, joobleCountry: JoobleCountry = "in"): Promise<Omit<JobBatch, "board">> {
  const search = jobSearchSchema.parse(value);
  const market = joobleMarkets[readJoobleCountry(joobleCountry)];
  if (!search.query) throw new JobsError("JOB_QUERY_REQUIRED", "Enter a role or skill to search.");
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(key)) throw new JobsError("JOB_SEARCH_CONFIG_INVALID", "Job search credentials are not configured correctly.", 503);
  try {
    let url: string, init: RequestInit;
    if (provider === "jooble") {
      url = `${market.endpoint}${encodeURIComponent(key)}`;
      init = { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ keywords: search.query, location: search.location || market.location, page: 1, ResultOnPage: 20 }) };
    } else {
      const params = new URLSearchParams({ engine: "google_jobs", q: search.query, location: search.location || "India", gl: "in", hl: "en", api_key: key });
      url = `https://serpapi.com/search.json?${params}`;
      init = { headers: { accept: "application/json" } };
    }
    const payload = await fetchJson(url, init, fetcher, provider === "jooble");
    return { provider, jobs: provider === "jooble" ? normalizeJooble(payload) : normalizeSerpApi(payload), complete: false, fetchedAt: new Date() };
  } catch (error) {
    if (provider === "jooble" && error instanceof ProviderHttpError) {
      if ([401, 403].includes(error.status)) throw new JobsError("JOOBLE_ACCESS_DENIED", `Jooble rejected API access for ${market.location}. Use an active key issued at ${market.registration}. Keys from another country cannot be used here.`, 502);
      if (error.status === 429) throw new JobsError("JOOBLE_QUOTA_REACHED", "Jooble's request limit was reached. Check the key's remaining quota before searching again. Saved jobs remain available.", 429);
    }
    throw new JobsError("JOB_SEARCH_UNAVAILABLE", `${sourceLabel(provider)} could not refresh jobs. Check the provider configuration or try again later.`, 502);
  }
}
