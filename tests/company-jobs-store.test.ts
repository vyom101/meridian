import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createCompanyJobsStore } from "../src/lib/company-jobs/store";
import { createJobsStore } from "../src/lib/jobs/store";
import { createWorkspaceStore } from "../src/lib/workspace/store";
import { createDashboardStore } from "../src/lib/dashboard/store";
import { createCandidateMatchingStore } from "../src/lib/candidate-matching/store";

const companyId = "21000000-0000-4000-8000-000000000001";
const otherCompanyId = "21000000-0000-4000-8000-000000000002";
const rep = { userId: "11000000-0000-4000-8000-000000000001", role: "company" as const };
const other = { userId: "11000000-0000-4000-8000-000000000002", role: "company" as const };
const student = { userId: "11000000-0000-4000-8000-000000000003", role: "student" as const };
const posting = { title: "Graduate Backend Engineer", description: "Build reliable TypeScript and PostgreSQL services with our engineering team.", location: "Mumbai", workPolicy: "hybrid" as const, applyUrl: "https://careers.acme.com/jobs/graduate", isOpen: true };

describe("company-managed job postings", () => {
  let pg: PGlite;
  let jobs: ReturnType<typeof createCompanyJobsStore>;
  let catalog: ReturnType<typeof createJobsStore>;
  let workspace: ReturnType<typeof createWorkspaceStore>;
  let dashboard: ReturnType<typeof createDashboardStore>;
  let matching: ReturnType<typeof createCandidateMatchingStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    jobs = createCompanyJobsStore(db); catalog = createJobsStore(db); workspace = createWorkspaceStore(db); dashboard = createDashboardStore(db); matching = createCandidateMatchingStore(db);
  });
  beforeEach(async () => {
    await pg.exec("TRUNCATE users, companies, jobs, applications, app_runtime.job_feed_boards CASCADE");
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name) VALUES($1,'company_rep','Rep','rep@example.com','College'),($2,'company_rep','Other','other@example.com','College'),($3,'student','Student','student@example.com','College')", [rep.userId, other.userId, student.userId]);
    await pg.query("INSERT INTO companies(id,name,domain) VALUES($1,'Acme','acme.com'),($2,'Other','other.com')", [companyId, otherCompanyId]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id,company_id) VALUES($1,$4),($2,$5),($3,null)", [rep.userId, other.userId, student.userId, companyId, otherCompanyId]);
  });
  afterAll(async () => { await pg?.close(); });

  it("publishes an employer-authored role for students, closes it without erasing applications, and reopens it", async () => {
    const created = await jobs.create(rep, posting);
    expect((await jobs.list(rep))[0]).toMatchObject({ ...posting, id: created.id });
    expect(await catalog.querySaved({ query: "Backend" })).toMatchObject([{ id: created.id, source: "Company posting", isOpen: true }]);
    await workspace.createApplication(student, { jobId: created.id, stage: "saved", appliedVia: "direct_portal" });
    const closed = await jobs.update(rep, created.id, { ...posting, isOpen: false, expectedUpdatedAt: created.updatedAt });
    expect(await catalog.querySaved({ query: "Backend" })).toEqual([]);
    expect((await pg.query("SELECT count(*)::int n FROM applications")).rows[0]).toEqual({ n: 1 });
    await jobs.update(rep, created.id, { ...posting, isOpen: true, expectedUpdatedAt: closed.updatedAt });
    expect(await catalog.querySaved({ query: "Backend" })).toHaveLength(1);
  });

  it("enforces the assigned company and current version, and cannot edit other or imported roles", async () => {
    const created = await jobs.create(rep, posting);
    await expect(jobs.create(student, posting)).rejects.toMatchObject({ status: 403 });
    await expect(jobs.update(other, created.id, { ...posting, expectedUpdatedAt: created.updatedAt })).rejects.toMatchObject({ status: 404 });
    await jobs.update(rep, created.id, { ...posting, title: "Changed", expectedUpdatedAt: created.updatedAt });
    await expect(jobs.update(rep, created.id, { ...posting, title: "Stale", expectedUpdatedAt: created.updatedAt })).rejects.toMatchObject({ code: "COMPANY_JOB_CONFLICT" });
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [rep.userId]);
    await expect(jobs.list(rep)).rejects.toMatchObject({ status: 403 });
  });

  it("rejects foreign tenant fields and unsafe application links", async () => {
    await expect(jobs.create(rep, { ...posting, companyId: otherCompanyId })).rejects.toThrow();
    await expect(jobs.create(rep, { ...posting, applyUrl: "http://localhost/admin" })).rejects.toThrow();
    expect(await jobs.list(other)).toEqual([]);
  });

  it("keeps company postings isolated when a job feed refreshes the same application URL", async () => {
    const created = await jobs.create(rep, posting);
    const now = new Date();
    const lease = await catalog.claim("ashby", "acme", rep.userId, now);
    await catalog.writeBatch(lease!, { provider: "ashby", board: "acme", complete: true, fetchedAt: now, jobs: [{
      externalId: "feed-1", title: "External feed title", companyName: "Acme", companyDomain: "acme.com",
      description: "External source description with different details.", location: null, workPolicy: null,
      keywords: [], sourceUrl: posting.applyUrl, applyUrl: posting.applyUrl,
    }] }, rep.userId);
    expect((await jobs.list(rep))[0]).toMatchObject({ id: created.id, title: posting.title, description: posting.description });
    const closed = await jobs.update(rep, created.id, { ...posting, isOpen: false, expectedUpdatedAt: created.updatedAt });
    expect(closed.updatedAt).not.toBe(created.updatedAt);
    expect((await catalog.querySaved({ query: "Graduate Backend" })).some((job) => job.id === created.id)).toBe(false);
    expect((await pg.query("SELECT count(DISTINCT job_id)::int n FROM app_runtime.job_sources")).rows[0]).toEqual({ n: 1 });
    expect(await catalog.querySaved({ query: "External feed" })).toEqual([]);
  });

  it("reuses an existing matching feed listing, confirms retried creates, and keeps closed roles visible to their owner", async () => {
    const now = new Date();
    const lease = await catalog.claim("ashby", "acme", rep.userId, now);
    await catalog.writeBatch(lease!, { provider: "ashby", board: "acme", complete: true, fetchedAt: now, jobs: [{
      externalId: "feed-2", title: "Existing external role", companyName: "Acme", companyDomain: "acme.com", description: "External public role description.", location: null, workPolicy: null, keywords: [], sourceUrl: posting.applyUrl, applyUrl: posting.applyUrl,
    }] }, rep.userId);
    const requestId = "71000000-0000-4000-8000-000000000001";
    const created = await jobs.create(rep, { ...posting, requestId });
    expect(await jobs.create(rep, { ...posting, requestId })).toEqual(created);
    expect((await pg.query("SELECT count(*)::int n FROM jobs")).rows).toEqual([{ n: 1 }]);
    await jobs.update(rep, created.id, { ...posting, isOpen: false, expectedUpdatedAt: created.updatedAt });
    expect(await catalog.querySaved({})).toEqual([]);
    expect((await dashboard.load({ userId: rep.userId, companyId }, "company")).jobs).toMatchObject([{ id: created.id, isOpen: false }]);
  });

  it.each(["Jooble", "Acme Ltd"])("recognizes a null-domain %s feed using the company's own application domain", async (companyName) => {
    const created = await jobs.create(rep, posting);
    const now = new Date(), lease = await catalog.claim("jooble", "query", rep.userId, now);
    await catalog.writeBatch(lease!, { provider: "jooble", board: "query", complete: false, fetchedAt: now, jobs: [{
      externalId: "search-result", title: "Search result", companyName, companyDomain: null, description: "An external search result.", location: null, workPolicy: null, keywords: [], sourceUrl: posting.applyUrl, applyUrl: posting.applyUrl,
    }] }, rep.userId);
    await jobs.update(rep, created.id, { ...posting, isOpen: false, expectedUpdatedAt: created.updatedAt });
    expect(await catalog.querySaved({})).toEqual([]);
    expect((await pg.query("SELECT count(DISTINCT job_id)::int n FROM app_runtime.job_sources")).rows[0]).toEqual({ n: 1 });
  });

  it("does not let a company posting merge a feed explicitly attributed to a different company domain", async () => {
    const created = await jobs.create(rep, posting);
    const now = new Date(), lease = await catalog.claim("ashby", "other", rep.userId, now);
    await catalog.writeBatch(lease!, { provider: "ashby", board: "other", complete: true, fetchedAt: now, jobs: [{
      externalId: "foreign-result", title: "Other company's role", companyName: "Other", companyDomain: "other.com", description: "A different employer's public role.", location: null, workPolicy: null, keywords: [], sourceUrl: posting.applyUrl, applyUrl: posting.applyUrl,
    }] }, rep.userId);
    await jobs.update(rep, created.id, { ...posting, isOpen: false, expectedUpdatedAt: created.updatedAt });
    expect(await catalog.querySaved({})).toMatchObject([{ title: "Other company's role", companyName: "Other" }]);
  });

  it("keeps an earlier null-domain feed copy under its existing ownership", async () => {
    const now = new Date(), lease = await catalog.claim("jooble", "query", rep.userId, now);
    await catalog.writeBatch(lease!, { provider: "jooble", board: "query", complete: false, fetchedAt: now, jobs: [{
      externalId: "earlier", title: "Search result", companyName: "Jooble", companyDomain: null, description: "An external search result.", location: null, workPolicy: null, keywords: [], sourceUrl: posting.applyUrl, applyUrl: posting.applyUrl,
    }] }, rep.userId);
    const created = await jobs.create(rep, posting);
    await jobs.update(rep, created.id, { ...posting, isOpen: false, expectedUpdatedAt: created.updatedAt });
    expect(await catalog.querySaved({})).toMatchObject([{ companyName: "Jooble", title: "Search result" }]);
    expect((await pg.query("SELECT count(DISTINCT job_id)::int n FROM app_runtime.job_sources")).rows[0]).toEqual({ n: 2 });
  });

  it("does not expose applicants when another company claims an unrelated generic feed URL", async () => {
    const now = new Date(), lease = await catalog.claim("jooble", "query", rep.userId, now);
    await catalog.writeBatch(lease!, { provider: "jooble", board: "query", complete: false, fetchedAt: now, jobs: [{
      externalId: "private-applicants", title: "Engineer", companyName: "Jooble", companyDomain: null, description: "A public job at the real employer.", location: null, workPolicy: null, keywords: [], sourceUrl: posting.applyUrl, applyUrl: posting.applyUrl,
    }] }, rep.userId);
    const existing = (await catalog.querySaved({}))[0];
    await workspace.createApplication(student, { jobId: existing.id, stage: "applied", appliedVia: "direct_portal" });
    const foreign = await jobs.create(other, posting);
    expect(foreign.id).not.toBe(existing.id);
    expect((await dashboard.load({ userId: other.userId, companyId: otherCompanyId }, "company")).applications).toEqual([]);
  });

  it.each(["natural", "alias"] as const)("does not transfer applicants when a later %s feed supplies a company domain", async (match) => {
    const now = new Date(), lease = await catalog.claim("jooble", "query", rep.userId, now);
    const base = { externalId: "stable", title: "Engineer", companyName: "Jooble", companyDomain: null as string | null, description: "A public job with employer identity not yet established.", location: null, workPolicy: null, keywords: [], sourceUrl: posting.applyUrl, applyUrl: posting.applyUrl };
    await catalog.writeBatch(lease!, { provider: "jooble", board: "query", complete: false, fetchedAt: now, jobs: [base] }, rep.userId);
    const existing = (await catalog.querySaved({}))[0];
    await workspace.createApplication(student, { jobId: existing.id, stage: "applied", appliedVia: "direct_portal" });
    const later = new Date(now.getTime() + 16 * 60_000), provider = match === "natural" ? "jooble" as const : "ashby" as const, board = match === "natural" ? "query" : "other";
    const refreshed = await catalog.claim(provider, board, rep.userId, later);
    await catalog.writeBatch(refreshed!, { provider, board, complete: false, fetchedAt: later, jobs: [{ ...base, externalId: match === "natural" ? "stable" : "new-alias", companyName: "Other", companyDomain: "other.com" }] }, rep.userId);
    expect((await dashboard.load({ userId: other.userId, companyId: otherCompanyId }, "company")).applications).toEqual([]);
    expect((await pg.query("SELECT company_id FROM jobs WHERE id=$1", [existing.id])).rows).toEqual([{ company_id: existing.companyId }]);
  });

  it("does not expose or claim generic domainless feed applicants for a company account", async () => {
    await pg.query("UPDATE companies SET domain=null WHERE id=$1", [otherCompanyId]);
    const now = new Date(), lease = await catalog.claim("jooble", "query", rep.userId, now);
    await catalog.writeBatch(lease!, { provider: "jooble", board: "query", complete: false, fetchedAt: now, jobs: [{
      externalId: "generic", title: "Generic Engineer", companyName: "Other", companyDomain: null, description: "This job has no verified employer domain.", location: null, workPolicy: null, keywords: [], sourceUrl: posting.applyUrl, applyUrl: posting.applyUrl,
    }] }, rep.userId);
    const feed = (await catalog.querySaved({}))[0];
    await workspace.createApplication(student, { jobId: feed.id, stage: "applied", appliedVia: "direct_portal" });
    expect((await dashboard.load({ userId: other.userId, companyId: otherCompanyId }, "company")).applications).toEqual([]);
    await expect(matching.load(other, { jobId: feed.id, minCgpa: null, requiredGithubTech: [], requiredSkills: [], githubEvidenceOnly: false })).rejects.toMatchObject({ code: "MATCH_JOB_UNAVAILABLE" });
    const own = await jobs.create(other, posting);
    expect(own.id).not.toBe(feed.id);
    await workspace.createApplication(student, { jobId: own.id, stage: "applied", appliedVia: "direct_portal" });
    expect((await dashboard.load({ userId: other.userId, companyId: otherCompanyId }, "company")).applications).toMatchObject([{ jobId: own.id }]);
    await expect(matching.load(other, { jobId: own.id, minCgpa: null, requiredGithubTech: [], requiredSkills: [], githubEvidenceOnly: false })).resolves.toMatchObject({ job: { id: own.id } });
  });
});
