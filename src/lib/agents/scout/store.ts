import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT, PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../../db/schema";
import { scoutEvidence } from "../../../db/schema/scout-evidence";
import { ScoutError } from "./errors";
import { canonicalCompanyDomain, canonicalLinkedinUrl } from "./evidence";
import { discoveryBatchSchema, scoutFiltersSchema, scoutQuerySchema, type ScoutCard, type ScoutProvenance } from "./schemas";
import type { ScoutStore } from "./service";
import { alumniCollegeAliases, canonicalAlumniCollege } from "./college";
import { parseHeadcount } from "./headcount";
import { companyNameKey, companySuffixPattern, locationPatterns } from "./filter-matching";

export type ScoutDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;
const exactText = (column: PgColumn, value: string) => sql`lower(btrim(${column})) = ${value.trim().toLowerCase()}`;

export function createScoutStore(db: ScoutDatabase): ScoutStore {
  return {
    async readActor(userId) {
      z.uuid().parse(userId);
      const [row] = await db.select({ id: schema.users.id, role: schema.users.role, collegeName: schema.users.collegeName }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
      return row ?? null;
    },
    async queryLake(value, options) {
      const filters = scoutFiltersSchema.parse(value);
      const conditions: SQL[] = [];
      const company = schema.companies;
      const contact = schema.contactsAndAlumni;
      if (filters.company_name) {
        const key = companyNameKey(filters.company_name);
        conditions.push(key ? sql`regexp_replace(regexp_replace(lower(btrim(${company.name})), ${companySuffixPattern}, '', 'i'), '[^[:alnum:]]', '', 'g') = ${key}` : sql`false`);
      }
      if (options?.companyDomains) conditions.push(inArray(company.domain, z.array(z.string().min(3).max(253)).min(1).max(4).parse(options.companyDomains).map(canonicalCompanyDomain)));
      if (options?.companyEvidenceTerms) {
        const terms = z.array(z.string().min(1).max(200)).min(1).max(3).parse(options.companyEvidenceTerms);
        const matches = terms.map((term) => sql`strpos(lower(company_evidence.quote), ${term.toLowerCase()}) > 0`);
        conditions.push(sql`exists (select 1 from ${scoutEvidence} as company_evidence where company_evidence.company_id = ${company.id} and company_evidence.contact_id is null and ${sql.join(matches, sql` and `)})`);
      }
      if (filters.company_location) conditions.push(exactText(company.hqLocation, filters.company_location));
      if (filters.headcount_range) {
        const target = parseHeadcount(filters.headcount_range)!;
        const valid = sql`${company.headcountRange} ~ '^[1-9][0-9]{0,5}(-[1-9][0-9]{0,5}|[+])?$'`;
        const lower = sql`case when ${valid} then split_part(rtrim(${company.headcountRange}, '+'), '-', 1)::int end`;
        const upper = sql`case when ${valid} and right(${company.headcountRange}, 1) <> '+' then coalesce(nullif(split_part(${company.headcountRange}, '-', 2), ''), ${company.headcountRange})::int end`;
        conditions.push(sql`${lower} >= ${target.min}`, sql`(${upper} is null or ${upper} >= ${lower})`);
        if (Number.isFinite(target.max)) conditions.push(sql`${upper} <= ${target.max}`);
      }
      if (filters.work_policy) conditions.push(eq(company.workPolicy, filters.work_policy));
      if (filters.industry) conditions.push(sql`exists (select 1 from unnest(${company.industryTags}) as industry_tag where lower(btrim(industry_tag)) = ${filters.industry.toLowerCase()})`);
      if (filters.seniority_level) conditions.push(filters.seniority_level === "vp_plus" ? inArray(contact.seniorityLevel, ["vp", "cxo"]) : eq(contact.seniorityLevel, filters.seniority_level));
      if (filters.is_alumni !== null) conditions.push(eq(contact.isAlumni, filters.is_alumni));
      if (filters.college_name) conditions.push(inArray(sql`lower(btrim(${contact.alumniCollegeName}))`, alumniCollegeAliases(filters.college_name)));
      if (filters.person_location) {
        const patterns = locationPatterns(filters.person_location);
        conditions.push(...(patterns.length ? patterns.map((pattern) => sql`${contact.location} ~* ${pattern}`) : [sql`false`]));
      }
      const { rows, evidence } = await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL statement_timeout = '10000ms'`);
        const rows = await tx.select({ company_id: company.id, company_name: company.name, company_domain: company.domain, headcount_range: company.headcountRange, work_policy: company.workPolicy, company_location: company.hqLocation, industry_tags: company.industryTags, contact_id: contact.id, contact_name: contact.fullName, title: contact.jobTitle, seniority_level: contact.seniorityLevel, person_location: contact.location, is_alumni: contact.isAlumni, alumni_college_name: contact.alumniCollegeName, email: contact.email, linkedin: contact.linkedinUrl })
          .from(company).leftJoin(contact, eq(contact.companyId, company.id)).where(and(...conditions))
          .orderBy(asc(company.name), asc(company.id), asc(contact.fullName), asc(contact.id)).limit(20);
        const ids = [...new Set(rows.map((row) => row.company_id))];
        const evidence = ids.length ? await tx.select({ companyId: scoutEvidence.companyId, contactId: scoutEvidence.contactId, source_url: scoutEvidence.sourceUrl, quote: scoutEvidence.quote }).from(scoutEvidence).where(inArray(scoutEvidence.companyId, ids)).orderBy(desc(scoutEvidence.lastVerifiedAt), asc(scoutEvidence.id)).limit(240) : [];
        return { rows, evidence };
      });
      const provenance = (companyId: string, contactId: string | null): ScoutProvenance[] => evidence.filter((entry) => entry.companyId === companyId && entry.contactId === contactId).slice(0, 6).map(({ source_url, quote }) => ({ source_url, quote }));
      return rows.map(({ email, linkedin, ...row }): ScoutCard => {
        let action: ScoutCard["action"] = null;
        if (email && z.email().safeParse(email).success) action = { type: "email", url: `mailto:${email}` };
        else if (linkedin) {
          try { action = { type: "linkedin", url: canonicalLinkedinUrl(linkedin) }; } catch { /* A legacy invalid URL is not an outreach action. */ }
        }
        return { ...row, industry_tags: row.industry_tags ?? [], action, company_provenance: provenance(row.company_id, null), contact_provenance: row.contact_id ? provenance(row.company_id, row.contact_id) : [] };
      });
    },
    async upsertDiscoveries(userId, sourceQuery, value) {
      z.uuid().parse(userId);
      const query = scoutQuerySchema.parse(sourceQuery);
      const batch = discoveryBatchSchema.parse(value);
      // Sort canonical keys to keep concurrent batches in a consistent lock order.
      const companies = batch.companies.map((company) => ({ ...company, domain: canonicalCompanyDomain(company.domain) })).sort((a, b) => a.domain.localeCompare(b.domain));
      const contacts = batch.contacts.map((contact) => ({ ...contact, alumni_college_name: contact.alumni_college_name ? canonicalAlumniCollege(contact.alumni_college_name) : null, company_domain: canonicalCompanyDomain(contact.company_domain), linkedin_url: canonicalLinkedinUrl(contact.linkedin_url) })).sort((a, b) => a.linkedin_url.localeCompare(b.linkedin_url));
      await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL statement_timeout = '10000ms'`);
        const [actor] = await tx.select({ role: schema.users.role }).from(schema.users).where(eq(schema.users.id, userId)).for("share").limit(1);
        if (!actor || !["student", "tpo"].includes(actor.role ?? "")) throw new ScoutError("SCOUT_FORBIDDEN", "The account can no longer save Scout discoveries.");
        const companyIds = new Map<string, string>();
        async function saveEvidence(companyId: string, contactId: string | null, evidence: ScoutProvenance[]) {
          for (const entry of evidence) {
            const fingerprint = createHash("sha256").update(JSON.stringify({ companyId, contactId, ...entry })).digest("hex");
            await tx.insert(scoutEvidence).values({ companyId, contactId, sourceUrl: entry.source_url, quote: entry.quote, fingerprint, discoveredByUserId: userId })
              .onConflictDoUpdate({ target: scoutEvidence.fingerprint, set: { lastVerifiedAt: new Date() } });
          }
        }
        for (const company of companies) {
          const [row] = await tx.insert(schema.companies).values({ id: randomUUID(), name: company.name, domain: company.domain, headcountRange: company.headcount_range, hqLocation: company.hq_location, workPolicy: company.work_policy ?? "unknown", industryTags: company.industry_tags, discoveredByUserId: userId })
            .onConflictDoUpdate({ target: schema.companies.domain, set: {
              name: sql`excluded.name`, headcountRange: sql`coalesce(excluded.headcount_range, ${schema.companies.headcountRange})`, hqLocation: sql`coalesce(excluded.hq_location, ${schema.companies.hqLocation})`,
              workPolicy: sql`case when excluded.work_policy is null or excluded.work_policy = 'unknown' then coalesce(${schema.companies.workPolicy}, excluded.work_policy) else excluded.work_policy end`,
              industryTags: sql`ARRAY(SELECT DISTINCT tag FROM unnest(coalesce(${schema.companies.industryTags}, ARRAY[]::text[]) || coalesce(excluded.industry_tags, ARRAY[]::text[])) AS tag ORDER BY tag)`,
              discoveredByUserId: sql`coalesce(${schema.companies.discoveredByUserId}, excluded.discovered_by_user_id)`, lastEnrichedAt: new Date(),
            } }).returning({ id: schema.companies.id });
          companyIds.set(company.domain, row.id);
          await saveEvidence(row.id, null, company.evidence);
        }
        for (const contact of contacts) {
          const companyId = companyIds.get(contact.company_domain);
          if (!companyId) throw new ScoutError("SCOUT_INVALID_EVIDENCE", "Each contact must reference a company in its validated batch.");
          const [saved] = await tx.insert(schema.contactsAndAlumni).values({ id: randomUUID(), companyId, fullName: contact.full_name, jobTitle: contact.job_title, seniorityLevel: contact.seniority_level, email: contact.email, linkedinUrl: contact.linkedin_url, location: contact.location, isAlumni: contact.is_alumni, alumniCollegeName: contact.alumni_college_name, alumniGraduationYear: contact.alumni_graduation_year, sourceQuery: query })
            .onConflictDoUpdate({ target: schema.contactsAndAlumni.linkedinUrl, set: {
              companyId: sql`excluded.company_id`, fullName: sql`excluded.full_name`, jobTitle: sql`excluded.job_title`,
              seniorityLevel: sql`case when excluded.job_title is distinct from ${schema.contactsAndAlumni.jobTitle} then excluded.seniority_level else coalesce(excluded.seniority_level, ${schema.contactsAndAlumni.seniorityLevel}) end`,
              email: sql`case when excluded.company_id is distinct from ${schema.contactsAndAlumni.companyId} then excluded.email else coalesce(excluded.email, ${schema.contactsAndAlumni.email}) end`,
              location: sql`case when excluded.company_id is distinct from ${schema.contactsAndAlumni.companyId} then excluded.location else coalesce(excluded.location, ${schema.contactsAndAlumni.location}) end`,
              isAlumni: sql`coalesce(excluded.is_alumni, ${schema.contactsAndAlumni.isAlumni})`, alumniCollegeName: sql`coalesce(excluded.alumni_college_name, ${schema.contactsAndAlumni.alumniCollegeName})`, alumniGraduationYear: sql`coalesce(excluded.alumni_graduation_year, ${schema.contactsAndAlumni.alumniGraduationYear})`, sourceQuery: query,
            } }).returning({ id: schema.contactsAndAlumni.id });
          await saveEvidence(companyId, saved.id, contact.evidence);
        }
      });
    },
  };
}
