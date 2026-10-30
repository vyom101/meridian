import { z } from "zod";
import { parseHeadcount } from "./headcount";

const shortText = z.string().trim().min(1).max(200);
export const scoutQuerySchema = z.string().trim().min(3).max(2000);
export const workPolicySchema = z.enum(["remote", "hybrid", "onsite", "unknown"]);
export const headcountSchema = z.string().max(13).regex(/^[1-9]\d{0,5}(?:-[1-9]\d{0,5}|\+)?$/).refine((value) => parseHeadcount(value) !== null, "Headcount bounds must be ordered.");
export const senioritySchema = z.enum(["cxo", "vp", "director", "manager", "recruiter", "ic"]);
export const scoutFiltersSchema = z.strictObject({
  company_name: shortText.nullable().default(null),
  company_location: shortText.nullable(), headcount_range: headcountSchema.nullable(),
  work_policy: workPolicySchema.nullable(), industry: shortText.nullable(),
  seniority_level: z.enum([...senioritySchema.options, "vp_plus"]).nullable(),
  is_alumni: z.boolean().nullable(), college_name: shortText.nullable(),
  person_location: shortText.nullable(), use_my_college: z.boolean(),
});
export type ScoutFilters = z.infer<typeof scoutFiltersSchema>;
export const sourceDocumentSchema = z.strictObject({ url: z.url().max(2000), title: z.string().max(500), content: z.string().max(25_000) });
export type ScoutSource = z.infer<typeof sourceDocumentSchema>;
const evidenceSchema = z.array(z.strictObject({ source_url: z.url().max(2000), quote: z.string().trim().min(3).max(3000) })).min(1).max(6);
export const discoveredCompanySchema = z.strictObject({
  name: shortText, domain: z.string().trim().min(3).max(2000),
  headcount_range: headcountSchema.nullable(), hq_location: shortText.nullable(),
  work_policy: workPolicySchema.nullable(), industry_tags: z.array(shortText).max(10), evidence: evidenceSchema,
});
export const discoveredContactSchema = z.strictObject({
  company_domain: z.string().trim().min(3).max(2000), full_name: shortText, job_title: shortText,
  seniority_level: senioritySchema.nullable(), email: z.email().max(320).nullable(),
  linkedin_url: z.url().max(2000), location: shortText.nullable(), is_alumni: z.boolean().nullable(),
  alumni_college_name: shortText.nullable(), alumni_graduation_year: z.number().int().min(1950).max(2100).nullable(), evidence: evidenceSchema,
});
export const discoveryBatchSchema = z.strictObject({ companies: z.array(discoveredCompanySchema).max(5), contacts: z.array(discoveredContactSchema).max(10) });
export type ScoutDiscoveryBatch = z.infer<typeof discoveryBatchSchema>;
export const scoutToolSchemas = {
  query_central_datalake: z.strictObject({ sql_filters: scoutFiltersSchema, company_domains: z.array(z.string().min(3).max(253)).min(1).max(4).optional(), company_evidence_terms: z.array(z.string().min(1).max(200)).min(1).max(3).optional() }),
  search_external_companies_and_jobs: z.strictObject({ query: scoutQuerySchema, filters: scoutFiltersSchema }),
  enrich_person_contact: z.strictObject({ company_domain: z.string().max(253), role_filter: scoutFiltersSchema.shape.seniority_level, college_filter: shortText.nullable() }),
  upsert_to_datalake: discoveryBatchSchema,
};
export type ScoutToolName = keyof typeof scoutToolSchemas;
export type ScoutProvenance = { source_url: string; quote: string };
export type ScoutCard = {
  match_context?: string;
  company_id: string; company_name: string; company_domain?: string | null;
  headcount_range: string | null; work_policy: string | null; company_location: string | null;
  contact_id: string | null; contact_name: string | null; title: string | null;
  is_alumni: boolean | null; alumni_college_name: string | null;
  action: { type: "email" | "linkedin"; url: string } | null;
  industry_tags?: string[]; seniority_level?: string | null; person_location?: string | null;
  company_provenance?: ScoutProvenance[]; contact_provenance?: ScoutProvenance[];
};
