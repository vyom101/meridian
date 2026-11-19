import { createHash } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type EnrichmentTarget = { id: string; name: string; domain: string | null; headcountRange: string | null; hqLocation: string | null; workPolicy: string | null; industryTags: string[]; jobLocation: string | null };
export type EnrichmentOutcome = "enriched" | "nothing_new" | "no_sources" | "unconfirmed_identity" | "failed";
export type EnrichmentUpdate = { domain?: string; headcountRange?: string; hqLocation?: string; workPolicy?: "remote" | "hybrid" | "onsite"; addTags?: string[] };
export type EnrichmentEvidence = { source_url: string; quote: string };

const RETRY_AFTER_DAYS = 30;
const RETRY_MISS_AFTER_DAYS = 7;

export function createEnrichmentStore(db: Database) {
  const { companies, companyEnrichment, scoutEvidence, jobs, jobSources } = schema;
  return {
    /**
     * Companies with a missing fact, not tried in the last 30 days. Employers with
     * open jobs come first: those are the ones students can apply to now.
     */
    async targets(limit: number): Promise<EnrichmentTarget[]> {
      z.number().int().min(1).max(50).parse(limit);
      const openJobs = sql<number>`(select count(*) from ${jobs} j join ${jobSources} s on s.job_id = j.id where j.company_id = ${companies.id} and s.is_open)`;
      const rows = await db.select({
        id: companies.id, name: companies.name, domain: companies.domain, headcountRange: companies.headcountRange, hqLocation: companies.hqLocation,
        workPolicy: companies.workPolicy, industryTags: companies.industryTags,
        jobLocation: sql<string | null>`(select j.location from ${jobs} j where j.company_id = ${companies.id} and j.location is not null limit 1)`,
      }).from(companies).leftJoin(companyEnrichment, eq(companyEnrichment.companyId, companies.id))
        .where(and(
          sql`(${companies.headcountRange} is null or ${companies.hqLocation} is null or ${companies.workPolicy} is null or ${companies.workPolicy} = 'unknown')`,
          // A miss can be a one-off (search and AI answers vary), so retry it sooner than a completed lookup.
          sql`(${companyEnrichment.attemptedAt} is null or ${companyEnrichment.attemptedAt} < now() - make_interval(days => case when ${companyEnrichment.outcome} in ('enriched', 'nothing_new') then ${RETRY_AFTER_DAYS}::int else ${RETRY_MISS_AFTER_DAYS}::int end))`,
        ))
        .orderBy(sql`${openJobs} desc`, sql`${companyEnrichment.attemptedAt} asc nulls first`, companies.name)
        .limit(limit);
      return rows.map((row) => ({ ...row, industryTags: row.industryTags ?? [] }));
    },
    /** Fill only facts that are still missing, on this exact company record, with their sources. */
    async apply(companyId: string, update: EnrichmentUpdate, evidence: EnrichmentEvidence[]): Promise<string[]> {
      z.uuid().parse(companyId);
      return db.transaction(async (tx) => {
        const [current] = await tx.select().from(companies).where(eq(companies.id, companyId)).for("update");
        if (!current) return [];
        const set: Partial<typeof companies.$inferInsert> = {};
        const filled: string[] = [];
        if (update.domain && !current.domain) {
          // Never take a domain another company record already owns.
          const [owner] = await tx.select({ id: companies.id }).from(companies).where(and(eq(companies.domain, update.domain), ne(companies.id, companyId))).limit(1);
          if (!owner) { set.domain = update.domain; filled.push("domain"); }
        }
        if (update.headcountRange && !current.headcountRange) { set.headcountRange = update.headcountRange; filled.push("headcount"); }
        if (update.hqLocation && !current.hqLocation) { set.hqLocation = update.hqLocation; filled.push("location"); }
        if (update.workPolicy && (!current.workPolicy || current.workPolicy === "unknown")) { set.workPolicy = update.workPolicy; filled.push("work_policy"); }
        const tags = current.industryTags ?? [];
        const added = (update.addTags ?? []).filter((tag) => !tags.some((existing) => existing.toLowerCase() === tag.toLowerCase()));
        if (added.length) { set.industryTags = [...tags, ...added].sort(); filled.push(...added.map((tag) => `tag:${tag}`)); }
        if (!filled.length) return [];
        await tx.update(companies).set({ ...set, lastEnrichedAt: new Date() }).where(eq(companies.id, companyId));
        for (const entry of evidence) {
          const fingerprint = createHash("sha256").update(JSON.stringify({ companyId, contactId: null, ...entry })).digest("hex");
          await tx.insert(scoutEvidence).values({ companyId, contactId: null, sourceUrl: entry.source_url, quote: entry.quote, fingerprint, discoveredByUserId: null })
            .onConflictDoUpdate({ target: scoutEvidence.fingerprint, set: { lastVerifiedAt: new Date() } });
        }
        return filled;
      });
    },
    async record(companyId: string, outcome: EnrichmentOutcome, fields: string[] = []) {
      z.uuid().parse(companyId);
      await db.insert(companyEnrichment).values({ companyId, outcome, fields, attemptedAt: new Date() })
        .onConflictDoUpdate({ target: companyEnrichment.companyId, set: { outcome, fields, attemptedAt: new Date() } });
    },
  };
}
export type EnrichmentStore = ReturnType<typeof createEnrichmentStore>;
