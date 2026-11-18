import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createJobsStore } from "../src/lib/jobs/store";
import { createJobsService } from "../src/lib/jobs/service";
import { fetchSearchPage } from "../src/lib/jobs/providers";
import type { JobBatch, DiscoveredJob } from "../src/lib/jobs/types";

const userId = randomUUID();
const now = new Date();
const later = new Date(now.getTime() + 16 * 60_000);
const feed = { provider: "ashby" as const, board: "supabase", companyName: "Supabase", domain: "supabase.com" };
const job = (id: string): DiscoveredJob => ({ externalId: id, title: `Engineer ${id}`, companyName: "Supabase", companyDomain: "supabase.com", description: "TypeScript and PostgreSQL in production", location: "India", workPolicy: null, keywords: ["TypeScript", "PostgreSQL"], sourceUrl: `https://jobs.ashbyhq.com/supabase/${id}`, applyUrl: `https://jobs.ashbyhq.com/supabase/${id}/application` });
const batch = (jobs: DiscoveredJob[], time = now): JobBatch => ({ provider: "ashby", board: "supabase", jobs, complete: true, fetchedAt: time });

describe("persisted job ingestion and read-through", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createJobsStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createJobsStore(db);
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, jobs, app_runtime.job_feed_boards CASCADE');
    await pg.query("INSERT INTO users (id,role,full_name,email,college_name) VALUES ($1,'student','Real Student','student@example.org','College')", [userId]);
  });
  afterAll(async () => { await pg?.close(); });
  async function save(value: JobBatch) {
    const lease = await store.claim(value.provider, value.board, userId, value.fetchedAt);
    expect(lease).not.toBeNull();
    await store.writeBatch(lease!, value, userId);
  }
  it("persists jobs before returning and deduplicates repeats without inventing attributes", async () => {
    await save(batch([job("a"), job("a"), job("b")]));
    const first = await store.querySaved({ query: "Engineer", location: "India" });
    expect(first).toHaveLength(2);
    await save(batch([{ ...job("a"), title: "Updated Engineer" }, job("b")], later));
    const updated = await store.querySaved({ query: "Updated" });
    expect(updated[0]).toMatchObject({ id: first.find((row) => row.title === "Engineer a")!.id, companyName: "Supabase", workPolicy: null, source: "Ashby", isOpen: true });
    expect((await pg.query("SELECT headcount_range,hq_location,work_policy FROM companies")).rows).toEqual([{ headcount_range: null, hq_location: null, work_policy: null }]);
    expect((await pg.query("SELECT count(*)::int n FROM contacts_and_alumni")).rows).toEqual([{ n: 0 }]);
  });
  it("matches role synonyms, ignores filler words and keeps short terms whole-word", async () => {
    const posting = (id: string, title: string, description: string): DiscoveredJob => ({ ...job(id), title, description });
    await save(batch([
      posting("sde", "Software Development Engineer Internship", "Build TypeScript services."),
      posting("go", "Platform Engineer", "Write Go services and Kubernetes operators."),
      posting("google", "Support Specialist", "Help teams using Google Workspace."),
    ]));
    const titles = async (query: string) => (await store.querySaved({ query })).map((row) => row.title).sort();
    expect(await titles("SDE intern jobs")).toEqual(["Software Development Engineer Internship"]);
    expect(await titles("find full stack roles")).toEqual([]);
    expect(await titles("golang")).toEqual(["Platform Engineer"]);
    expect(await titles("go")).toEqual(["Platform Engineer"]);
  });
  it("scheduled refresh closes roles the employer board no longer lists, without a signed-in user", async () => {
    await save(batch([job("a"), job("b")]));
    const service = createJobsService({ store, feeds: [feed], keys: {}, now: () => later, fetchEmployer: async () => batch([job("a")], later) });
    expect(await service.refreshEmployerBoards()).toEqual({ boards: 1, refreshed: 1, skipped: 0, failed: 0 });
    expect((await store.querySaved({})).map((row) => row.title)).toEqual(["Engineer a"]);
    // The board's 15-minute cooldown stops a second run from re-fetching immediately.
    expect(await service.refreshEmployerBoards()).toEqual({ boards: 1, refreshed: 0, skipped: 1, failed: 0 });
  });
  it("never runs a paid search provider without a signed-in user", async () => {
    await expect(store.claim("jooble", "query", null, now)).rejects.toMatchObject({ code: "JOB_ACCOUNT_REQUIRED" });
  });
  it("closes absent jobs only for a fully successful complete employer board", async () => {
    await save(batch([job("a"), job("b")]));
    const service = createJobsService({ store, feeds: [feed], keys: {}, now: () => later, fetchEmployer: async () => { throw new Error("network failure private-key"); } });
    const failed = await service.refresh(userId, {});
    expect(failed.jobs).toHaveLength(2);
    expect(failed.errors.join(" ")).not.toContain("private-key");
    const afterFailure = new Date(later.getTime() + 61_000);
    await save(batch([job("a")], afterFailure));
    expect((await store.querySaved({})).map((row) => row.title)).toEqual(["Engineer a"]);
    expect((await pg.query("SELECT external_id,is_open FROM app_runtime.job_sources ORDER BY external_id")).rows).toEqual([{ external_id: "a", is_open: true }, { external_id: "b", is_open: false }]);
  });
  it("reconciles a successful empty board while an expired worker cannot overwrite a new lease", async () => {
    await save(batch([job("a")]));
    const stale = await store.claim("ashby", "supabase", userId, later);
    const next = new Date(later.getTime() + 61_000);
    const current = await store.claim("ashby", "supabase", userId, next);
    expect(current?.leaseId).not.toBe(stale?.leaseId);
    await expect(store.writeBatch(stale!, batch([job("stale")], next), userId)).rejects.toMatchObject({ code: "JOB_REFRESH_EXPIRED" });
    await store.writeBatch(current!, batch([], next), userId);
    expect(await store.querySaved({})).toEqual([]);
    expect((await pg.query("SELECT external_id,is_open FROM app_runtime.job_sources")).rows).toEqual([{ external_id: "a", is_open: false }]);
  });
  it("never closes other aggregator results for a partial search page", async () => {
    await save({ ...batch([{ ...job("a"), companyDomain: null }, { ...job("b"), companyDomain: null }]), provider: "jooble", board: "queryhash", complete: false });
    await save({ ...batch([{ ...job("a"), companyDomain: null }], later), provider: "jooble", board: "queryhash", complete: true });
    expect(await store.querySaved({})).toHaveLength(2);
  });
  it("deduplicates public sources by canonical apply URL without overwriting a private manual job", async () => {
    const manualId = randomUUID();
    const privateCompany = randomUUID();
    await pg.query("INSERT INTO companies(id,name) VALUES($1,'Private Company')", [privateCompany]);
    await pg.query("INSERT INTO jobs(id,company_id,title,jd_raw_text) VALUES($1,$2,'Private notes','Private resume preferences')", [manualId, privateCompany]);
    await pg.query("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url,canonical_apply_url) VALUES($1,'manual',$2,$4,$3,$3,$3)", [manualId, userId, job("a").applyUrl, manualId]);
    await save(batch([job("a")]));
    await save({ ...batch([{ ...job("a"), externalId: "search-id", companyDomain: null, description: "Short snippet", applyUrl: `${job("a").applyUrl}?utm_source=google` }]), provider: "serpapi", board: "queryhash", complete: false });
    const visible = await store.querySaved({});
    expect(visible).toHaveLength(1);
    expect(visible[0].id).not.toBe(manualId);
    expect(visible[0].description).toBe("TypeScript and PostgreSQL in production");
    expect((await pg.query("SELECT title FROM jobs WHERE id=$1", [manualId])).rows).toEqual([{ title: "Private notes" }]);
    expect((await pg.query("SELECT count(*)::int n FROM app_runtime.job_sources WHERE provider <> 'manual'")).rows).toEqual([{ n: 2 }]);
  });
  it("does not let an aggregator alias reopen a vacancy closed by its employer", async () => {
    const time = new Date();
    await save(batch([job("a")], time));
    await save({ ...batch([{ ...job("a"), externalId: "search-alias", companyDomain: null }], time), provider: "serpapi", board: "queryhash", complete: false });
    const refreshed = new Date(time.getTime() + 16 * 60_000);
    await save(batch([], refreshed));
    expect(await store.querySaved({})).toEqual([]);
  });
  it("expires old aggregator-only discoveries without deleting tracked jobs", async () => {
    await save({ ...batch([{ ...job("old"), companyDomain: null }], new Date(Date.now() - 25 * 60 * 60_000)), provider: "jooble", board: "queryhash", complete: false });
    expect(await store.querySaved({})).toEqual([]);
    expect((await pg.query<{ n: number }>("SELECT count(*)::int n FROM jobs")).rows[0].n).toBe(1);
  });
  it("retains stale Jooble catalog cards without reopening them or changing verification times", async () => {
    const checked = new Date(Date.now() - 25 * 60 * 60_000);
    await save({ ...batch([{ ...job("old-catalog"), companyDomain: null }], checked), provider: "jooble", board: "queryhash", complete: false });
    expect(await store.querySaved({})).toEqual([]);
    const catalog = await store.querySaved({}, { includeStale: true });
    expect(catalog).toHaveLength(1);
    expect(catalog[0]).toMatchObject({ source: "Jooble", isOpen: false, needsRecheck: true, lastVerifiedAt: checked.toISOString() });
    const lease = await store.claim("jooble", "queryhash", userId, now);
    await store.writeBatch(lease!, { ...batch([{ ...job("old-catalog"), companyDomain: null }]), provider: "jooble", board: "queryhash", complete: false }, userId);
    expect((await store.querySaved({}, { includeStale: true }))[0]).toMatchObject({ isOpen: true, needsRecheck: false });
  });
  it("never exposes employer-closed jobs in the stale catalog through aggregator aliases", async () => {
    await save(batch([job("closed-catalog")]));
    await save({ ...batch([{ ...job("closed-catalog"), externalId: "alias", companyDomain: null }]), provider: "jooble", board: "queryhash", complete: false });
    await save(batch([], later));
    expect(await store.querySaved({}, { includeStale: true })).toEqual([]);
  });
  it("keeps one upstream search job across query caches when its application URL changes", async () => {
    const time = new Date();
    await save({ ...batch([{ ...job("stable-id"), companyDomain: null }], time), provider: "jooble", board: "first-query", complete: false });
    const first = await store.querySaved({});
    await save({ ...batch([{ ...job("stable-id"), companyDomain: null, title: "Updated search role", applyUrl: "https://careers.supabase.com/new-application" }], time), provider: "jooble", board: "second-query", complete: false });
    const second = await store.querySaved({});
    expect(second).toHaveLength(1);
    expect(second[0].id).toBe(first[0].id);
    expect(second[0].title).toBe("Updated search role");
    expect((await pg.query<{ n: number }>("SELECT count(*)::int n FROM jobs")).rows[0].n).toBe(1);
  });
  it("returns the employer's current application link ahead of a newer aggregator copy", async () => {
    const time = new Date();
    const updated = new Date(time.getTime() + 16 * 60_000);
    await save(batch([job("a")], time));
    await save({ ...batch([{ ...job("a"), externalId: "google-alias", companyDomain: null }], time), provider: "serpapi", board: "first-query", complete: false });
    const currentUrl = "https://careers.supabase.com/current-application";
    await save(batch([{ ...job("a"), applyUrl: currentUrl }], updated));
    await save({ ...batch([{ ...job("a"), externalId: "google-alias", companyDomain: null }], new Date(updated.getTime() + 61_000)), provider: "serpapi", board: "second-query", complete: false });
    expect((await store.querySaved({}))[0]).toMatchObject({ applyUrl: currentUrl, source: "Ashby" });
  });
  it("throttles repeated and varying queries against one durable user budget", async () => {
    const first = await store.claim("jooble", "query-one", userId, now);
    expect(first).not.toBeNull();
    expect(await store.claim("jooble", "query-one", userId, now)).toBeNull();
    // An assistant request may run several planned searches: eight per minute.
    for (let index = 2; index <= 8; index++) expect(await store.claim(index % 2 ? "jooble" : "serpapi", `query-${index}`, userId, now)).not.toBeNull();
    await expect(store.claim("jooble", "query-three", userId, now)).rejects.toMatchObject({ status: 429 });
    expect((await pg.query("SELECT minute_count,day_count FROM app_runtime.job_discovery_usage")).rows).toEqual([{ minute_count: 8, day_count: 8 }]);
    expect((await pg.query("SELECT board FROM app_runtime.job_feed_boards WHERE board='query-three'")).rows).toEqual([]);
  });
  it("enforces the daily paid request cap even when every query uses a new minute", async () => {
    for (let index = 0; index < 40; index++) expect(await store.claim("jooble", `daily-${index}`, userId, new Date(now.getTime() + index * 61_000))).not.toBeNull();
    await expect(store.claim("serpapi", "daily-over", userId, new Date(now.getTime() + 41 * 61_000))).rejects.toMatchObject({ status: 429 });
    expect(await store.claim("jooble", "next-day", userId, new Date(now.getTime() + 24 * 60 * 60_000))).not.toBeNull();
    expect((await pg.query("SELECT minute_count,day_count FROM app_runtime.job_discovery_usage")).rows).toEqual([{ minute_count: 1, day_count: 1 }]);
  });
  it("rolls back every job and source change if a later record changes employer identity", async () => {
    await save(batch([job("a"), job("b")]));
    const lease = await store.claim("ashby", "supabase", userId, later);
    await expect(store.writeBatch(lease!, batch([{ ...job("a"), title: "Must not persist" }, { ...job("b"), companyDomain: "othercompany.org" }], later), userId)).rejects.toMatchObject({ code: "JOB_COMPANY_CONFLICT" });
    expect((await store.querySaved({})).map((row) => row.title).sort()).toEqual(["Engineer a", "Engineer b"]);
    expect((await pg.query("SELECT count(*)::int n FROM companies")).rows).toEqual([{ n: 1 }]);
  });
  it("queries persisted jobs first and falls back to SerpApi only after a sparse Jooble search", async () => {
    const events: string[] = [];
    const service = createJobsService({
      store: { ...store, async querySaved(search) { events.push("read"); return store.querySaved(search); }, async writeBatch(lease, value, actor) { await store.writeBatch(lease, value, actor); events.push("written"); } },
      feeds: [], keys: { jooble: "primary-secret", serpapi: "fallback-secret" }, now: () => now,
      async fetchSearch(provider) { events.push(provider); return { provider, jobs: [{ ...job(provider), companyDomain: null }], complete: false, fetchedAt: now }; },
    });
    const response = await service.refresh(userId, { query: "Engineer", location: "India" });
    expect(response.jobs).toHaveLength(2);
    expect(events[0]).toBe("read");
    expect(events.indexOf("jooble")).toBeLessThan(events.indexOf("serpapi"));
    expect(events.filter((event) => event === "written")).toHaveLength(2);
    expect((await pg.query("SELECT count(*)::int n FROM jobs")).rows).toEqual([{ n: 2 }]);
    expect(await store.querySaved({ query: "unrelated", location: "India" })).toEqual([]);
  });
  it("does not expose discoveries when their write-back fails", async () => {
    const response = await createJobsService({ store: { ...store, async writeBatch() { throw new Error("database secret"); } }, feeds: [feed], keys: {}, now: () => now, fetchEmployer: async () => batch([job("fresh")]) }).refresh(userId, {});
    expect(response.jobs).toEqual([]);
    expect(response.errors.join(" ")).toContain("saved");
    expect(response.errors.join(" ")).not.toContain("database secret");
  });

  it("persists real-format Jooble IDs and company records before rereading dashboard results", async () => {
    const id = "-8999246424283472001";
    const row = JSON.stringify({ id: "UPSTREAM_ID", title: "Software Developer", company: "Published Employer", location: "Mumbai", snippet: "Build Python services", link: `https://in.jooble.org/jdp/${id}` }).replace('"UPSTREAM_ID"', id);
    let requests = 0;
    const service = createJobsService({ store, feeds: [], keys: { jooble: "test-key" }, joobleCountry: "in",
      fetchSearch: (provider, search, key, _fetcher, country) => fetchSearchPage(provider, search, key, async () => {
        requests++;
        return new Response(`{"totalCount":1,"jobs":[${row}]}`, { headers: { "content-type": "application/json" } });
      }, country),
    });
    const result = await service.refresh(userId, { query: "Software Developer", location: "Mumbai" });
    expect(result.errors).toEqual([]);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({ companyName: "Published Employer", source: "Jooble", location: "Mumbai" });
    expect((await pg.query("SELECT external_id FROM app_runtime.job_sources WHERE provider='jooble'")).rows).toEqual([{ external_id: id }]);
    expect((await pg.query("SELECT name, domain FROM companies")).rows).toEqual([{ name: "Published Employer", domain: null }]);
    await service.refresh(userId, { query: "Software Developer", location: "Mumbai" });
    expect(requests).toBe(1);
  });

  it("keeps India and US query leases separate and passes the configured market to Jooble", async () => {
    const markets: unknown[] = [];
    const refresh = (joobleCountry: "in" | "us") => createJobsService({ store, feeds: [], keys: { jooble: "test-key" }, joobleCountry,
      async fetchSearch(provider, _search, _key, _fetcher, country) { markets.push(country); return { provider, jobs: [], complete: false, fetchedAt: new Date() }; },
    }).refresh(userId, { query: "Engineer" });
    await refresh("in");
    await refresh("us");
    expect(markets).toEqual(["in", "us"]);
    expect((await pg.query("SELECT count(*)::int n FROM app_runtime.job_feed_boards WHERE provider='jooble'")).rows).toEqual([{ n: 2 }]);
  });
  it("treats search metacharacters literally and excludes manual-only jobs", async () => {
    await save(batch([job("a")]));
    expect(await store.querySaved({ query: "%" })).toEqual([]);
    expect(await store.querySaved({ query: "' OR 1=1 --" })).toEqual([]);
  });
});
