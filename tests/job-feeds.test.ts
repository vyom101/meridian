import { describe, expect, it } from "vitest";
import { readJobFeeds, publicHttpsUrl, canonicalApplyUrl, readJoobleCountry } from "../src/lib/jobs/config";
import { normalizeAshby, normalizeGreenhouse, normalizeJooble, normalizeSerpApi, fetchEmployerFeed, fetchSearchPage } from "../src/lib/jobs/providers";

const feed = { provider: "ashby" as const, board: "supabase", companyName: "Supabase", domain: "supabase.com" };
const ashbyJob = { id: "job-one", title: "Software Engineer", location: "India", isListed: true, descriptionPlain: "Build TypeScript services with PostgreSQL.", jobUrl: "https://jobs.ashbyhq.com/supabase/job-one", applyUrl: "https://jobs.ashbyhq.com/supabase/job-one/application" };

describe("public job source boundaries", () => {
  it("restricts Jooble country configuration to documented fixed endpoints", () => {
    expect(readJoobleCountry("")).toBe("in");
    expect(readJoobleCountry(" IN ")).toBe("in");
    expect(readJoobleCountry("us")).toBe("us");
    for (const value of ["https://attacker.example", "../us", "uk"]) expect(() => readJoobleCountry(value)).toThrow();
  });
  it("validates fixed-provider board identifiers and rejects URL-shaped configuration", () => {
    expect(readJobFeeds(JSON.stringify([feed]))).toEqual([feed]);
    for (const change of [{ board: "../admin" }, { board: "https://localhost" }, { domain: "127.0.0.1" }, { provider: "jooble" }]) {
      expect(() => readJobFeeds(JSON.stringify([{ ...feed, ...change }]))).toThrow();
    }
    expect(readJobFeeds("[]")).toEqual([]);
  });
  it("rejects unsafe links and preserves a canonical identity without tracking parameters", () => {
    for (const url of ["http://example.com/a", "https://localhost/a", "https://127.0.0.1/a", "https://[::1]/a", "https://192.168.1.2/a", "https://user:pass@example.com/a", "https://internal.local/a", "https://example.com:8443/a", "javascript:alert(1)"]) {
      expect(() => publicHttpsUrl(url)).toThrow();
    }
    expect(canonicalApplyUrl("https://jobs.ashbyhq.com/supabase/job-one/application?utm_source=google&ref=feed#top")).toBe("https://jobs.ashbyhq.com/supabase/job-one/application");
    expect(canonicalApplyUrl("https://careers.example.org/jobs?gh_jid=123&utm_medium=feed")).toBe("https://careers.example.org/jobs?gh_jid=123");
  });
});

describe("documented employer feed normalization", () => {
  it("uses explicit work policy and never fabricates company attributes", () => {
    const [job] = normalizeAshby({ apiVersion: "1", jobs: [ashbyJob] }, feed);
    expect(job).toMatchObject({ externalId: "job-one", title: "Software Engineer", companyName: "Supabase", companyDomain: "supabase.com", location: "India", workPolicy: null, keywords: ["TypeScript", "PostgreSQL"] });
    expect(normalizeAshby({ apiVersion: "1", jobs: [{ ...ashbyJob, workplaceType: "Hybrid" }] }, feed)[0].workPolicy).toBe("hybrid");
    expect(normalizeAshby({ apiVersion: "1", jobs: [{ ...ashbyJob, isListed: false }] }, feed)).toEqual([]);
  });
  it("rejects malformed or paginated feeds instead of treating them as complete", () => {
    expect(() => normalizeAshby({ apiVersion: "1", jobs: [ashbyJob, { title: "broken" }] }, feed)).toThrow();
    expect(() => normalizeAshby({ apiVersion: "1", jobs: [ashbyJob], nextPage: "token" }, feed)).toThrow();
    expect(() => normalizeGreenhouse({ jobs: [], meta: { total: 2 } }, { ...feed, provider: "greenhouse" })).toThrow();
  });
  it("converts Greenhouse descriptions to text and retains the original employer link", () => {
    const [job] = normalizeGreenhouse({ jobs: [{ id: 42, internal_job_id: 9, title: "Engineer", content: "&lt;p&gt;Build Python &amp;amp; SQL.&lt;/p&gt;", location: { name: "Mumbai" }, absolute_url: "https://job-boards.greenhouse.io/supabase/jobs/42" }], meta: { total: 1 } }, { ...feed, provider: "greenhouse" });
    expect(job).toMatchObject({ externalId: "42", description: "Build Python & SQL.", applyUrl: "https://job-boards.greenhouse.io/supabase/jobs/42", workPolicy: null });
  });
  it("never follows feed redirects or accepts a response larger than its bound", async () => {
    const result = await fetchEmployerFeed(feed, async (url, options) => {
      expect(url).toBe("https://api.ashbyhq.com/posting-api/job-board/supabase");
      expect(options?.redirect).toBe("error");
      return Response.json({ apiVersion: "1", jobs: [ashbyJob] });
    });
    expect(result.jobs).toHaveLength(1);
    expect(result.complete).toBe(true);
    await expect(fetchEmployerFeed(feed, async () => new Response("{}", { headers: { "content-type": "application/json", "content-length": "9000000" } }))).rejects.toThrow();
    await expect(fetchEmployerFeed(feed, async () => new Response("a".repeat(8_000_001), { headers: { "content-type": "application/json" } }))).rejects.toThrow();
  });
});

describe("bounded aggregator search", () => {
  it("retains published links without inferring employer domains or remote policy", () => {
    const [job] = normalizeJooble({ totalCount: 200, jobs: [{ id: "123", title: "Developer", company: "Published Employer", location: "Mumbai", snippet: "Work with Python", link: "https://in.jooble.org/desc/123", source: "Employer" }] });
    expect(job).toMatchObject({ externalId: "123", companyName: "Published Employer", companyDomain: null, workPolicy: null, sourceUrl: "https://in.jooble.org/desc/123", applyUrl: "https://in.jooble.org/desc/123" });
  });
  it("uses a safe SerpApi apply option and rejects missing links", () => {
    const [job] = normalizeSerpApi({ jobs_results: [{ job_id: "g1", title: "Developer", company_name: "Employer", location: "India", description: "TypeScript", apply_options: [{ title: "Bad", link: "https://localhost/a" }, { title: "Company", link: "https://careers.example.org/jobs/9" }] }] });
    expect(job).toMatchObject({ externalId: "g1", applyUrl: "https://careers.example.org/jobs/9", companyDomain: null });
    expect(() => normalizeSerpApi({ jobs_results: [{ job_id: "g2", title: "Broken", company_name: "Employer", description: "Missing apply link", apply_options: [] }] })).toThrow();
  });
  it("makes only one India search request and redacts upstream errors containing credentials", async () => {
    let calls = 0;
    const result = await fetchSearchPage("jooble", { query: "developer", location: "Mumbai" }, "secret-key", async (url, options) => {
      calls++;
      expect(url).toBe("https://in.jooble.org/api/secret-key");
      expect(JSON.parse(options?.body as string)).toMatchObject({ keywords: "developer", location: "Mumbai", page: 1 });
      return Response.json({ totalCount: 500, jobs: [] });
    });
    expect(calls).toBe(1);
    expect(result.complete).toBe(false);
    const error = await fetchSearchPage("serpapi", { query: "developer" }, "secret-key", async () => { throw new Error("upstream URL api_key=secret-key"); }).catch((error: Error) => error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("could not refresh jobs");
    expect((error as Error).message).not.toContain("secret-key");
  });

  it("uses the US endpoint and default location for a US-issued Jooble key", async () => {
    const result = await fetchSearchPage("jooble", { query: "developer" }, "secret-key", async (url, options) => {
      expect(url).toBe("https://jooble.org/api/secret-key");
      expect(JSON.parse(String(options?.body))).toMatchObject({ keywords: "developer", location: "United States", page: 1, ResultOnPage: 20 });
      expect(options?.redirect).toBe("error");
      return Response.json({ totalCount: 0, jobs: [] });
    }, "us");
    expect(result.jobs).toEqual([]);
  });

  it("explains a rejected India key without exposing credentials or an upstream HTML error", async () => {
    let requests = 0;
    const error = await fetchSearchPage("jooble", { query: "developer", location: "Mumbai" }, "secret-key", async () => {
      requests++;
      return new Response("<html>secret-key private provider diagnostic</html>", { status: 403 });
    }).catch((error: Error) => error);
    expect(error).toMatchObject({ code: "JOOBLE_ACCESS_DENIED", message: expect.stringContaining("in.jooble.org/api/about") });
    expect((error as Error).message).not.toContain("secret-key");
    expect((error as Error).message).not.toContain("private provider diagnostic");
    expect(requests).toBe(1);
  });

  it("reports Jooble quota failures separately without retrying", async () => {
    let requests = 0;
    await expect(fetchSearchPage("jooble", { query: "developer" }, "secret-key", async () => {
      requests++;
      return new Response(null, { status: 429 });
    })).rejects.toMatchObject({ code: "JOOBLE_QUOTA_REACHED", status: 429 });
    expect(requests).toBe(1);
  });

  it("preserves real Jooble signed 64-bit IDs without rounding or merging nearby postings", async () => {
    const ids = ["9223372036854775807", "9223372036854775806", "-8999246424283472001"];
    const rows = ids.map((id) => JSON.stringify({ id: "UPSTREAM_ID", title: "Developer", company: "Published Employer", location: "Mumbai", snippet: "Build Python services", link: `https://in.jooble.org/jdp/${id}` }).replace('"UPSTREAM_ID"', id));
    const result = await fetchSearchPage("jooble", { query: "developer", location: "Mumbai" }, "secret-key", async () =>
      new Response(`{"totalCount":3,"jobs":[${rows.join(",")}]}`, { headers: { "content-type": "application/json" } }));
    expect(result.jobs.map((job) => job.externalId)).toEqual(ids);
    expect(new Set(result.jobs.map((job) => job.externalId)).size).toBe(3);
  });
});
