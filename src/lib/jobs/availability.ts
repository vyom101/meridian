import { and, eq, exists, gt, inArray, not, or } from "drizzle-orm";
import type { AnyPgColumn, PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../../db/schema";

export const publicJobProviders = ["ashby", "greenhouse", "jooble", "serpapi"] as const;
const employers = ["company", "ashby", "greenhouse"];
const aggregators = ["jooble", "serpapi"];
export const AGGREGATOR_FRESHNESS_MS = 24 * 60 * 60_000;
type AvailabilitySource = { provider: string; isOpen: boolean; lastVerifiedAt: Date };

export const isEmployerSource = (source: Pick<AvailabilitySource, "provider">) => employers.includes(source.provider);

/** A complete employer board is authoritative over incomplete search copies. */
export function isPublicJobOpen(sources: AvailabilitySource[], at = new Date()): boolean {
  const company = sources.filter((source) => source.provider === "company");
  if (company.length) return company.some((source) => source.isOpen);
  const direct = sources.filter(isEmployerSource);
  if (direct.length) return direct.some((source) => source.isOpen);
  return sources.some((source) => aggregators.includes(source.provider) && source.isOpen && source.lastVerifiedAt.getTime() > at.getTime() - AGGREGATOR_FRESHNESS_MS);
}

/** Expired verification is not evidence that the publisher closed a listing. */
export function isPublicJobInCatalog(sources: AvailabilitySource[]): boolean {
  const company = sources.filter((source) => source.provider === "company");
  if (company.length) return company.some((source) => source.isOpen);
  const direct = sources.filter(isEmployerSource);
  if (direct.length) return direct.some((source) => source.isOpen);
  return sources.some((source) => aggregators.includes(source.provider) && source.isOpen);
}

/** Apply the same availability rule in SQL before loading any catalog records. */
export function openPublicJobWhere(db: PgDatabase<PgQueryResultHKT, typeof schema>, jobId: AnyPgColumn, at = new Date()) {
  return publicJobWhere(db, jobId, at);
}

export function catalogPublicJobWhere(db: PgDatabase<PgQueryResultHKT, typeof schema>, jobId: AnyPgColumn) {
  return publicJobWhere(db, jobId, null);
}

function publicJobWhere(db: PgDatabase<PgQueryResultHKT, typeof schema>, jobId: AnyPgColumn, at: Date | null) {
  const source = schema.jobSources;
  const anyCompany = exists(db.select({ id: source.id }).from(source).where(and(eq(source.jobId, jobId), eq(source.provider, "company"))));
  const openCompany = exists(db.select({ id: source.id }).from(source).where(and(eq(source.jobId, jobId), eq(source.provider, "company"), eq(source.isOpen, true))));
  const anyEmployer = exists(db.select({ id: source.id }).from(source).where(and(eq(source.jobId, jobId), inArray(source.provider, employers))));
  const openEmployer = exists(db.select({ id: source.id }).from(source).where(and(eq(source.jobId, jobId), inArray(source.provider, employers), eq(source.isOpen, true))));
  const freshAggregator = exists(db.select({ id: source.id }).from(source).where(and(eq(source.jobId, jobId), inArray(source.provider, aggregators), eq(source.isOpen, true), at ? gt(source.lastVerifiedAt, new Date(at.getTime() - AGGREGATOR_FRESHNESS_MS)) : undefined)));
  return or(openCompany, and(not(anyCompany), or(openEmployer, and(not(anyEmployer), freshAggregator))))!;
}
