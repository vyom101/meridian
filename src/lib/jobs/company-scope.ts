import { and, eq, exists, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../../db/schema";

type Reader = Pick<PgDatabase<PgQueryResultHKT, typeof schema>, "select">;

/** Domainless aggregate identities may see only postings authored by their account or created as campus drives. */
export function companyJobScope(db: Reader, companyId: string, domain: string | null) {
  if (domain?.trim()) return sql<boolean>`true`;
  return or(
    exists(db.select({ id: schema.jobSources.id }).from(schema.jobSources).where(and(eq(schema.jobSources.jobId, schema.jobs.id), eq(schema.jobSources.provider, "company"), eq(schema.jobSources.board, companyId)))),
    exists(db.select({ id: schema.campusDrives.id }).from(schema.campusDrives).where(eq(schema.campusDrives.jobId, schema.jobs.id))),
  )!;
}
