import { randomUUID } from "node:crypto";
import { jobQueryTerms, needsWordBoundary, locationAlternatives } from "./query-terms";
import { and, asc, desc, eq, ne, notInArray, or, sql, type SQL, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { canonicalApplyUrl, jobSearchSchema, publicHttpsUrl } from "./config";
import { companyOwnsApplyHost } from "./company-identity";
import { catalogPublicJobWhere, openPublicJobWhere } from "./availability";
import { JobsError, sourceLabel, type JobBatch, type JobLease, type JobSearch, type PublicJob, type PublicJobProvider } from "./types";

export type JobsDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;
export type JobsStore = ReturnType<typeof createJobsStore>;
const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");
const providerSchema = z.enum(["ashby", "greenhouse", "jooble", "serpapi"]);
const boardSchema = z.string().min(1).max(80).regex(/^[a-z0-9_-]+$/i);
const isSearch = (provider: string) => provider === "jooble" || provider === "serpapi";

export function createJobsStore(db: JobsDatabase) {
  return {
    async querySaved(value: JobSearch, { includeStale = false } = {}): Promise<PublicJob[]> {
      const search = jobSearchSchema.parse(value);
      const job = schema.jobs, source = schema.jobSources, company = schema.companies;
      const at = new Date();
      const conditions: SQL[] = [eq(source.isOpen, true), ne(source.provider, "manual"), includeStale ? catalogPublicJobWhere(db, job.id) : openPublicJobWhere(db, job.id, at)];
      for (const term of jobQueryTerms(search.query)) {
        conditions.push(or(...term.alternatives.flatMap((alternative) => {
          if (needsWordBoundary(alternative)) {
            // Postgres word boundaries; the term is alphanumeric, so nothing needs escaping.
            const word = `\\m${alternative}\\M`;
            return [sql`${job.title} ~* ${word}`, sql`${company.name} ~* ${word}`, sql`${job.jdRawText} ~* ${word}`];
          }
          const pattern = `%${escapeLike(alternative)}%`;
          return [sql`${job.title} ilike ${pattern}`, sql`${company.name} ilike ${pattern}`, sql`${job.jdRawText} ilike ${pattern}`];
        }))!);
      }
      if (search.location) {
        // Any spelling of the city, plus remote roles open to India (a city search shouldn't hide them).
        const places = locationAlternatives(search.location).map((place) => sql`${job.location} ilike ${`%${escapeLike(place)}%`}`);
        // A bare "Remote", or one naming India/anywhere/worldwide. "Remote, AMER" or "Remote, APAC" is for other regions.
        const remoteForIndia = and(eq(job.workPolicy, "remote"), or(isNull(job.location), sql`${job.location} ~* ${"(india|anywhere|worldwide|global)"}`, sql`${job.location} ~* ${"^\\s*remote\\s*$"}`));
        conditions.push(or(...places, /^remote$/i.test(search.location.trim()) ? undefined : remoteForIndia)!);
      }
      const uniqueJobs = db.selectDistinctOn([job.id], {
        id: job.id, title: job.title, companyId: sql<string>`${company.id}`.as("company_id"), companyName: company.name,
        description: job.jdRawText, location: job.location, workPolicy: job.workPolicy, keywords: job.extractedAtsKeywords,
        applyUrl: source.applyUrl, sourceUrl: source.sourceUrl, provider: source.provider,
        lastVerifiedAt: source.lastVerifiedAt, isOpen: sql<boolean>`${openPublicJobWhere(db, job.id, at)}`.as("is_open"),
      }).from(job).innerJoin(company, eq(company.id, job.companyId)).innerJoin(source, eq(source.jobId, job.id))
        .where(and(...conditions)).orderBy(asc(job.id), sql`case when ${source.provider} = 'company' then 0 when ${source.provider} in ('ashby', 'greenhouse') then 1 else 2 end`, desc(source.lastVerifiedAt), asc(source.id)).as("unique_jobs");
      const rows = await db.select().from(uniqueJobs).orderBy(desc(uniqueJobs.lastVerifiedAt), asc(uniqueJobs.id)).limit(25).offset((search.page - 1) * 25);
      return rows.flatMap(({ provider, lastVerifiedAt, ...row }) => {
        try {
          return [{ ...row, ...(includeStale ? { needsRecheck: !row.isOpen } : {}), applyUrl: publicHttpsUrl(row.applyUrl), sourceUrl: publicHttpsUrl(row.sourceUrl), keywords: row.keywords ?? [], source: sourceLabel(provider), lastVerifiedAt: lastVerifiedAt.toISOString() }];
        } catch { return []; }
      });
    },

    /** userId is null only for the scheduled refresh, which may only re-check employer boards (never paid search providers). */
    async claim(provider: PublicJobProvider, board: string, userId: string | null, now: Date): Promise<JobLease | null> {
      providerSchema.parse(provider); boardSchema.parse(board); z.uuid().nullable().parse(userId); z.date().parse(now);
      if (userId === null && isSearch(provider)) throw new JobsError("JOB_ACCOUNT_REQUIRED", "Search providers are only queried for a signed-in account.", 401);
      return db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL statement_timeout = '10000ms'`);
        const table = schema.jobFeedBoards;
        await tx.insert(table).values({ provider, board }).onConflictDoNothing();
        const [row] = await tx.select().from(table).where(and(eq(table.provider, provider), eq(table.board, board))).for("update");
        if (!row || (row.leaseUntil && row.leaseUntil > now) || (row.lastSucceededAt && now.getTime() - row.lastSucceededAt.getTime() < 15 * 60_000) || (row.lastAttemptedAt && now.getTime() - row.lastAttemptedAt.getTime() < 60_000)) return null;
        if (isSearch(provider) && userId) {
          const usage = schema.jobDiscoveryUsage;
          await tx.insert(usage).values({ userId, minuteStartedAt: now, dayStartedAt: now }).onConflictDoNothing();
          const [current] = await tx.select().from(usage).where(eq(usage.userId, userId)).for("update");
          const minuteExpired = now.getTime() - current.minuteStartedAt.getTime() >= 60_000;
          const dayExpired = now.getTime() - current.dayStartedAt.getTime() >= 24 * 60 * 60_000;
          const minuteCount = minuteExpired ? 0 : current.minuteCount, dayCount = dayExpired ? 0 : current.dayCount;
          // An assistant request may run a few planned searches; keep a firm daily ceiling.
          if (minuteCount >= 8 || dayCount >= 40) throw new JobsError("JOB_SEARCH_LIMIT", "Your job search limit has been reached. Saved jobs remain available; try again later.", 429);
          await tx.update(usage).set({ minuteStartedAt: minuteExpired ? now : current.minuteStartedAt, dayStartedAt: dayExpired ? now : current.dayStartedAt, minuteCount: minuteCount + 1, dayCount: dayCount + 1 }).where(eq(usage.userId, userId));
        }
        const leaseId = randomUUID();
        await tx.update(table).set({ lastAttemptedAt: now, leaseId, leaseUntil: new Date(now.getTime() + 60_000) }).where(and(eq(table.provider, provider), eq(table.board, board)));
        return { provider, board, leaseId };
      });
    },

    async release(lease: JobLease): Promise<void> {
      await db.update(schema.jobFeedBoards).set({ leaseId: null, leaseUntil: null }).where(and(eq(schema.jobFeedBoards.provider, lease.provider), eq(schema.jobFeedBoards.board, lease.board), eq(schema.jobFeedBoards.leaseId, lease.leaseId)));
    },

    async writeBatch(lease: JobLease, batch: JobBatch, userId: string | null): Promise<void> {
      z.uuid().nullable().parse(userId); providerSchema.parse(batch.provider); boardSchema.parse(batch.board); z.date().parse(batch.fetchedAt);
      if (lease.provider !== batch.provider || lease.board !== batch.board || batch.jobs.length > 1000) throw new JobsError("JOB_BATCH_INVALID", "The job source returned an invalid batch.", 502);
      const unique = new Map(batch.jobs.map((job) => [job.externalId, { ...job, applyUrl: publicHttpsUrl(job.applyUrl), sourceUrl: publicHttpsUrl(job.sourceUrl), canonical: canonicalApplyUrl(job.applyUrl) }]));
      await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL statement_timeout = '20000ms'`);
        // Shared lock makes exact URL dedup atomic across different provider leases.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(192047116)`);
        const boards = schema.jobFeedBoards, sources = schema.jobSources, jobs = schema.jobs, companies = schema.companies;
        const [board] = await tx.select().from(boards).where(and(eq(boards.provider, lease.provider), eq(boards.board, lease.board))).for("update");
        if (!board || board.leaseId !== lease.leaseId || !board.leaseUntil || board.leaseUntil <= batch.fetchedAt) throw new JobsError("JOB_REFRESH_EXPIRED", "The refresh expired. Retry to load current jobs.", 409);
        const [actor] = userId ? await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).limit(1) : [{ id: null }];
        if (!actor) throw new JobsError("JOB_ACCOUNT_REQUIRED", "Sign in before refreshing jobs.", 401);
        const companyIds = new Map<string, string>();
        for (const job of [...unique.values()].sort((a, b) => a.canonical.localeCompare(b.canonical))) {
          // Search queries have separate leases, but the provider's stable job ID
          // still identifies one posting when a publisher changes its apply URL.
          const [natural] = await tx.select({ jobId: sources.jobId, companyDomain: sources.companyDomain }).from(sources).where(and(eq(sources.provider, batch.provider), isSearch(batch.provider) ? undefined : eq(sources.board, batch.board), eq(sources.externalId, job.externalId))).orderBy(desc(sources.lastVerifiedAt), asc(sources.id)).limit(1);
          const authoredCandidates = natural ? [] : await tx.select({ jobId: sources.jobId, companyDomain: sources.companyDomain, domain: companies.domain }).from(sources)
            .innerJoin(jobs, eq(jobs.id, sources.jobId)).innerJoin(companies, eq(companies.id, jobs.companyId))
            .where(and(eq(sources.provider, "company"), eq(sources.canonicalApplyUrl, job.canonical))).limit(100);
          const matchingCompany = authoredCandidates.filter((row) => job.companyDomain ? row.domain === job.companyDomain : companyOwnsApplyHost(job.canonical, row.domain));
          const authored = matchingCompany.length === 1 ? matchingCompany[0] : undefined;
          const [alias] = natural || authored ? [] : await tx.select({ jobId: sources.jobId, companyDomain: sources.companyDomain }).from(sources).where(and(ne(sources.provider, "manual"), ne(sources.provider, "company"), eq(sources.canonicalApplyUrl, job.canonical))).orderBy(asc(sources.id)).limit(1);
          if (natural?.companyDomain && job.companyDomain && natural.companyDomain !== job.companyDomain) throw new JobsError("JOB_COMPANY_CONFLICT", "An employer source changed its identity. Check the configured board.", 502);
          const matched = natural ?? authored ?? (alias && (!alias.companyDomain || !job.companyDomain || alias.companyDomain === job.companyDomain) ? alias : undefined);
          let companyId: string | undefined;
          if (matched) {
            const [existing] = await tx.select({ companyId: jobs.companyId, domain: companies.domain }).from(jobs)
              .leftJoin(companies, eq(companies.id, jobs.companyId)).where(eq(jobs.id, matched.jobId));
            if (!existing?.companyId || job.companyDomain && existing.domain && existing.domain !== job.companyDomain) throw new JobsError("JOB_COMPANY_CONFLICT", "An employer source changed its identity. Check the configured board.", 502);
            // Existing applications belong to this saved job. A later provider
            // assertion must never transfer them to a different company.
            companyId = existing.companyId;
            if (job.companyDomain && !existing.domain && !companyIds.has(job.companyDomain)) {
              const [discovered] = await tx.insert(companies).values({ id: randomUUID(), name: job.companyName, domain: job.companyDomain, discoveredByUserId: userId, lastEnrichedAt: batch.fetchedAt })
                .onConflictDoUpdate({ target: companies.domain, set: { name: job.companyName, lastEnrichedAt: batch.fetchedAt } }).returning({ id: companies.id });
              companyIds.set(job.companyDomain, discovered.id);
            }
          }
          if (!companyId) {
            const key = job.companyDomain ?? `unknown:${job.companyName.toLowerCase()}`;
            companyId = companyIds.get(key);
            if (!companyId && job.companyDomain) {
              const [company] = await tx.insert(companies).values({ id: randomUUID(), name: job.companyName, domain: job.companyDomain, discoveredByUserId: userId, lastEnrichedAt: batch.fetchedAt }).onConflictDoUpdate({ target: companies.domain, set: { name: job.companyName, lastEnrichedAt: batch.fetchedAt } }).returning({ id: companies.id });
              companyId = company.id;
            } else if (!companyId) {
              const [existing] = await tx.select({ id: companies.id }).from(companies).where(and(sql`${companies.domain} is null`, sql`lower(${companies.name}) = ${job.companyName.toLowerCase()}`)).limit(1);
              if (existing) companyId = existing.id;
              else {
                const [company] = await tx.insert(companies).values({ id: randomUUID(), name: job.companyName, discoveredByUserId: userId, lastEnrichedAt: batch.fetchedAt }).returning({ id: companies.id });
                companyId = company.id;
              }
            }
            companyIds.set(key, companyId);
          }
          const jobId = matched?.jobId ?? randomUUID();
          const values = { companyId, title: job.title, jdRawText: job.description, location: job.location, workPolicy: job.workPolicy, extractedAtsKeywords: job.keywords, channel: "direct_off_campus" as const };
          if (!matched) await tx.insert(jobs).values({ id: jobId, ...values });
          else {
            const [direct] = isSearch(batch.provider) ? await tx.select({ id: sources.id }).from(sources).where(and(eq(sources.jobId, jobId), or(eq(sources.provider, "ashby"), eq(sources.provider, "greenhouse")))).limit(1) : [];
            const [companySource] = await tx.select({ id: sources.id }).from(sources).where(and(eq(sources.jobId, jobId), eq(sources.provider, "company"))).limit(1);
            if (!direct && !companySource) await tx.update(jobs).set(values).where(eq(jobs.id, jobId));
          }
          await tx.insert(sources).values({ jobId, provider: batch.provider, board: batch.board, externalId: job.externalId, sourceUrl: job.sourceUrl, applyUrl: job.applyUrl, canonicalApplyUrl: job.canonical, companyDomain: job.companyDomain, lastVerifiedAt: batch.fetchedAt, isOpen: true })
            .onConflictDoUpdate({ target: [sources.provider, sources.board, sources.externalId], set: { jobId, sourceUrl: job.sourceUrl, applyUrl: job.applyUrl, canonicalApplyUrl: job.canonical, companyDomain: job.companyDomain, lastVerifiedAt: batch.fetchedAt, isOpen: true } });
        }
        if (batch.complete && !isSearch(batch.provider)) {
          await tx.update(sources).set({ isOpen: false, lastVerifiedAt: batch.fetchedAt }).where(and(eq(sources.provider, batch.provider), eq(sources.board, batch.board), unique.size ? notInArray(sources.externalId, [...unique.keys()]) : undefined));
        }
        await tx.update(boards).set({ lastSucceededAt: batch.fetchedAt, leaseId: null, leaseUntil: null }).where(and(eq(boards.provider, lease.provider), eq(boards.board, lease.board), eq(boards.leaseId, lease.leaseId)));
      });
    },
  };
}
