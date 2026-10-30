import { randomUUID } from "node:crypto";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { DashboardError } from "../dashboard/read-model";
import { canonicalApplyUrl, publicHttpsUrl } from "../jobs/config";
import type { WorkspaceActor } from "../workspace/schemas";
import { companyJobCreateRequestSchema, companyJobUpdateSchema, type CompanyJob, type CompanyJobInput } from "./schemas";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
const denied = () => new DashboardError("COMPANY_JOB_FORBIDDEN", "This action requires an assigned company account.", 403);
const missing = () => new DashboardError("COMPANY_JOB_NOT_FOUND", "This company posting is unavailable for your account.", 404);
const conflict = () => new DashboardError("COMPANY_JOB_CONFLICT", "This posting changed. Refresh it and review the latest details before saving.", 409);

async function companyAccount(tx: Transaction, actor: WorkspaceActor) {
  if (actor.role !== "company") throw denied();
  z.uuid().parse(actor.userId);
  const [row] = await tx.select({ companyId: schema.accountAccess.companyId, domain: schema.companies.domain }).from(schema.users)
    .innerJoin(schema.accountAccess, eq(schema.accountAccess.userId, schema.users.id))
    .innerJoin(schema.companies, eq(schema.companies.id, schema.accountAccess.companyId))
    .where(and(eq(schema.users.id, actor.userId), eq(schema.users.role, "company_rep"), eq(schema.accountAccess.disabled, false))).for("share");
  if (!row?.companyId) throw denied();
  return { companyId: row.companyId, domain: row.domain };
}

function validUrl(value: string): string {
  try { return publicHttpsUrl(value); }
  catch { throw new DashboardError("COMPANY_JOB_URL", "Enter a public HTTPS application link.", 400); }
}

function project(job: typeof schema.jobs.$inferSelect, source: typeof schema.jobSources.$inferSelect): CompanyJob {
  return { id: job.id, title: job.title, description: job.jdRawText, location: job.location, workPolicy: job.workPolicy,
    applyUrl: source.applyUrl, isOpen: source.isOpen, updatedAt: source.lastVerifiedAt.toISOString() };
}

function jobFields(input: CompanyJobInput) {
  return { title: input.title, jdRawText: input.description, location: input.location, workPolicy: input.workPolicy };
}

export function createCompanyJobsStore(db: Database) {
  return {
    async list(actor: WorkspaceActor): Promise<CompanyJob[]> {
      return db.transaction(async (tx) => {
        const account = await companyAccount(tx, actor);
        const rows = await tx.select({ job: schema.jobs, source: schema.jobSources }).from(schema.jobs)
          .innerJoin(schema.jobSources, eq(schema.jobSources.jobId, schema.jobs.id))
          .where(and(eq(schema.jobs.companyId, account.companyId), eq(schema.jobSources.provider, "company"), eq(schema.jobSources.board, account.companyId)))
          .orderBy(asc(schema.jobs.title), asc(schema.jobs.id));
        return rows.map(({ job, source }) => project(job, source));
      });
    },
    async create(actor: WorkspaceActor, value: unknown) {
      const input = companyJobCreateRequestSchema.parse(value);
      const url = validUrl(input.applyUrl), canonical = canonicalApplyUrl(url);
      return db.transaction(async (tx) => {
        if (actor.role !== "company") throw denied();
        // The same lock serializes matching against concurrent external-feed imports.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(192047116)`);
        const account = await companyAccount(tx, actor);
        const requestId = input.requestId ?? randomUUID();
        const [retry] = await tx.select({ job: schema.jobs, source: schema.jobSources }).from(schema.jobSources)
          .innerJoin(schema.jobs, eq(schema.jobs.id, schema.jobSources.jobId))
          .where(and(eq(schema.jobSources.provider, "company"), eq(schema.jobSources.board, account.companyId), eq(schema.jobSources.externalId, requestId), eq(schema.jobs.companyId, account.companyId))).limit(1);
        if (retry) {
          const old = project(retry.job, retry.source);
          if (old.title !== input.title || old.description !== input.description || old.location !== input.location || old.workPolicy !== input.workPolicy || old.applyUrl !== url || old.isOpen !== input.isOpen) throw conflict();
          return { id: old.id, updatedAt: old.updatedAt };
        }
        const [duplicate] = await tx.select({ id: schema.jobSources.id }).from(schema.jobSources)
          .where(and(eq(schema.jobSources.provider, "company"), eq(schema.jobSources.board, account.companyId), eq(schema.jobSources.canonicalApplyUrl, canonical))).limit(1);
        if (duplicate) throw new DashboardError("COMPANY_JOB_DUPLICATE", "A company posting already uses this application link. Edit the existing posting instead.", 409);
        const [feed] = account.domain ? await tx.select({ id: schema.jobs.id }).from(schema.jobSources).innerJoin(schema.jobs, eq(schema.jobs.id, schema.jobSources.jobId))
          .where(and(eq(schema.jobs.companyId, account.companyId), eq(schema.jobs.channel, "direct_off_campus"), ne(schema.jobSources.provider, "manual"), ne(schema.jobSources.provider, "company"), eq(schema.jobSources.canonicalApplyUrl, canonical))).limit(1)
          : [];
        const id = feed?.id ?? randomUUID(), now = new Date();
        if (feed) await tx.update(schema.jobs).set({ ...jobFields(input), extractedAtsKeywords: null, jdEmbedding: null }).where(eq(schema.jobs.id, id));
        else await tx.insert(schema.jobs).values({ id, companyId: account.companyId, channel: "direct_off_campus", ...jobFields(input) });
        await tx.insert(schema.jobSources).values({ jobId: id, provider: "company", board: account.companyId, externalId: requestId,
          sourceUrl: url, applyUrl: url, canonicalApplyUrl: canonical, companyDomain: account.domain, isOpen: input.isOpen, lastVerifiedAt: now });
        return { id, updatedAt: now.toISOString() };
      });
    },
    async update(actor: WorkspaceActor, id: string, value: unknown) {
      z.uuid().parse(id);
      const input = companyJobUpdateSchema.parse(value), url = validUrl(input.applyUrl);
      return db.transaction(async (tx) => {
        if (actor.role !== "company") throw denied();
        await tx.execute(sql`SELECT pg_advisory_xact_lock(192047116)`);
        const account = await companyAccount(tx, actor);
        // Lock the job first, matching the student application save order.
        const [job] = await tx.select().from(schema.jobs).where(and(eq(schema.jobs.id, id), eq(schema.jobs.companyId, account.companyId))).for("update");
        if (!job) throw missing();
        const [source] = await tx.select().from(schema.jobSources).where(and(eq(schema.jobSources.jobId, id), eq(schema.jobSources.provider, "company"), eq(schema.jobSources.board, account.companyId))).for("update");
        if (!source) throw missing();
        const prior = project(job, source);
        const unchanged = prior.title === input.title && prior.description === input.description && prior.location === input.location && prior.workPolicy === input.workPolicy && prior.applyUrl === url && prior.isOpen === input.isOpen;
        if (unchanged) return { id, updatedAt: prior.updatedAt };
        if (prior.updatedAt !== new Date(input.expectedUpdatedAt).toISOString()) throw conflict();
        const canonical = canonicalApplyUrl(url);
        const [duplicate] = await tx.select({ id: schema.jobSources.id }).from(schema.jobSources).where(and(eq(schema.jobSources.provider, "company"), eq(schema.jobSources.board, account.companyId), eq(schema.jobSources.canonicalApplyUrl, canonical), ne(schema.jobSources.id, source.id))).limit(1);
        if (duplicate) throw new DashboardError("COMPANY_JOB_DUPLICATE", "A company posting already uses this application link. Edit the existing posting instead.", 409);
        const [otherFeed] = await tx.select({ id: schema.jobs.id }).from(schema.jobSources).innerJoin(schema.jobs, eq(schema.jobs.id, schema.jobSources.jobId))
          .where(and(eq(schema.jobs.companyId, account.companyId), ne(schema.jobs.id, id), ne(schema.jobSources.provider, "manual"), eq(schema.jobSources.canonicalApplyUrl, canonical))).limit(1);
        if (otherFeed) throw new DashboardError("COMPANY_JOB_DUPLICATE", "This link is already used by another saved company listing. Use a different link or manage that listing separately.", 409);
        const now = new Date(Math.max(Date.now(), source.lastVerifiedAt.getTime() + 1));
        await tx.update(schema.jobs).set({ ...jobFields(input), ...(job.title !== input.title || job.jdRawText !== input.description ? { extractedAtsKeywords: null, jdEmbedding: null } : {}) }).where(eq(schema.jobs.id, id));
        await tx.update(schema.jobSources).set({ applyUrl: url, sourceUrl: url, canonicalApplyUrl: canonical, isOpen: input.isOpen, lastVerifiedAt: now }).where(eq(schema.jobSources.id, source.id));
        return { id, updatedAt: now.toISOString() };
      });
    },
  };
}
export type CompanyJobsStore = ReturnType<typeof createCompanyJobsStore>;
