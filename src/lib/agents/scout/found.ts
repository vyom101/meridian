import type { ScoutDiscoveryBatch, ScoutFilters } from "./schemas";
import { sameAlumniCollege } from "./college";
import { employerInSector } from "./alumni";
import { matchesCompanyName, matchesLocation } from "./filter-matching";

/** A contact that was just verified and saved, shown to the user before the whole search finishes. */
export type FoundContact = { name: string; title: string; company: string; href: string };
/** Progress updates; `found` carries contacts the moment they are saved to the data lake. */
export type ScoutProgress = (message: string, found?: FoundContact[]) => void;

/** Email first, LinkedIn otherwise — the same outreach rule as the final answer. */
export function foundContacts(batch: ScoutDiscoveryBatch): FoundContact[] {
  const companies = new Map(batch.companies.map((company) => [company.domain.toLowerCase(), company.name]));
  return batch.contacts.map((contact) => ({
    name: contact.full_name, title: contact.job_title,
    company: companies.get(contact.company_domain.toLowerCase()) ?? contact.company_domain,
    href: contact.email ? `mailto:${contact.email}` : contact.linkedin_url,
  }));
}

type FoundFilters = Pick<ScoutFilters, "is_alumni" | "college_name" | "seniority_level" | "person_location" | "company_name" | "industry">;

/**
 * Only the saved contacts the final answer will also show. Everything verified is still saved
 * to the data lake, but "found so far" should never list someone outside what was asked
 * (for example a non-banker when the request was alumni at banks).
 */
export function matchingFoundContacts(batch: ScoutDiscoveryBatch, filters: FoundFilters): FoundContact[] {
  const companies = new Map(batch.companies.map((company) => [company.domain.toLowerCase(), company]));
  const contacts = batch.contacts.filter((contact) => {
    if (filters.seniority_level && !(filters.seniority_level === "vp_plus" ? ["vp", "cxo"].includes(contact.seniority_level ?? "") : contact.seniority_level === filters.seniority_level)) return false;
    if (filters.person_location && !matchesLocation(contact.location, filters.person_location)) return false;
    if (!filters.is_alumni) return true;
    if (contact.is_alumni !== true) return false;
    if (filters.college_name && !sameAlumniCollege(contact.alumni_college_name ?? "", filters.college_name)) return false;
    const company = companies.get(contact.company_domain.toLowerCase());
    if (filters.company_name && !matchesCompanyName(company?.name, filters.company_name)) return false;
    // A sector can only be checked against the employer's saved details; without them, wait for the final answer.
    if (filters.industry && !(company && employerInSector({ company_name: company.name, industry_tags: company.industry_tags, headcount_range: company.headcount_range }, filters.industry))) return false;
    return true;
  });
  return foundContacts({ ...batch, contacts });
}
