import { z } from "zod";
import { scoutFiltersSchema, type ScoutCard } from "./schemas";
import type { PublicJob } from "../../jobs/types";
import { normalizeAlumniWording } from "./alumni-language";
import type { UnverifiedScoutLead } from "./unverified";

export const combinedScoutIntentSchema = z.strictObject({
  job_query: z.string().trim().min(1).max(200).nullable(),
  company_name: z.string().trim().min(1).max(200).nullable(),
  startup_only: z.boolean(), contact_required: z.boolean(),
  company_filters: scoutFiltersSchema,
  alumni_filters: scoutFiltersSchema.nullable(),
});
export type CombinedScoutIntent = z.infer<typeof combinedScoutIntentSchema>;
export type CombinedScoutJob = { job: PublicJob; company: ScoutCard; contacts: ScoutCard[] };
export type UncertainScoutResult = { job?: PublicJob; company?: ScoutCard; reasons: string[] };
export type NamedHiringContact = { full_name: string; job_title: string; company_name: string; source_url: string; source_title: string; quote: string };
export type CombinedScoutResult = {
  jobs: CombinedScoutJob[]; contacts: ScoutCard[]; alumni: ScoutCard[];
  uncertain: UncertainScoutResult[]; reasons: string[];
  unverified_leads?: UnverifiedScoutLead[];
  /** People a job page names as its hiring contact, quoted from that page, with no email or LinkedIn found. */
  named_contacts?: NamedHiringContact[];
  used_external_search: boolean; discovery_limited: boolean; status: "complete" | "partial" | "empty";
};

/** Keep mixed discovery out of the job-only route, while saved-record questions stay local. */
export function isCombinedScoutQuery(query: string): boolean {
  query = normalizeAlumniWording(query);
  return /\b(?:find|search|discover|scout|look\s+for)\b/i.test(query)
    && /\b(?:jobs?|openings?|roles?)\b/i.test(query)
    && /\b(?:contacts?|recruiters?|founders?|alumni|email|linkedin|startups?|headcount)\b|\b\d+\s*[-–—]\s*\d+\s*(?:people|employees|staff|members)\b/i.test(query)
    && !/\b(?:saved|existing|my\s+applications?)\b/i.test(query);
}
