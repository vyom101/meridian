import { z } from "zod";
import { companyDetailsSchema } from "./companies";
import { companyBlock, groundCompany } from "./company-grounding";
import { canonicalCompanyDomain, canonicalLinkedinUrl, titleSupportsSeniority, validateDiscoveryBatch } from "./evidence";
import { ScoutError } from "./errors";
import { senioritySchema, type ScoutDiscoveryBatch, type ScoutSource } from "./schemas";
import type { NamedHiringContact } from "./combined-schemas";

/**
 * Startup job pages often name the person hiring ("Hiring contact: Vanchha Tiwari,
 * Founder") without a LinkedIn link, so Scout could not save them. This step reads
 * that named person from the page, confirms the company's official site, and looks
 * for the person's own LinkedIn profile. A contact is saved only if Scout's normal
 * evidence check passes on those real pages; otherwise nothing is saved.
 */
export const leadPeopleSchema = z.strictObject({ people: z.array(z.strictObject({
  company_name: z.string().trim().min(1).max(200), full_name: z.string().trim().min(3).max(120), job_title: z.string().trim().min(2).max(160),
  quote: z.string().trim().min(5).max(500),
})).max(2) });
export type LeadPeopleModel = {
  extractLeadPeople(source: ScoutSource): Promise<unknown>;
  extractCompanyDetails(query: string, sources: ScoutSource[]): Promise<unknown>;
};
type Search = (query: string, options?: { limit: 5 | 10 }) => Promise<ScoutSource[]>;

const hiringCue = /\b(?:hiring contact|hiring manager|founder|co-?founder|ceo|cto|hr|human resources|talent acquisition|recruiter|people (?:team|operations)|reach out to|contact person)\b/i;
const normal = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();
const mentions = (text: string, value: string) => normal(text).includes(normal(value));
const legal = (value: string) => value.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\b(?:private|pvt|limited|ltd|inc|llc|llp|technologies|technology|tech|solutions|labs?)\b/g, " ").replace(/\s+/g, " ").trim();

/** Pages worth the extra lookups: a hiring person is named and the requested city appears. */
export function promisingLeads(sources: ScoutSource[], city: string | null, limit = 2): ScoutSource[] {
  return [...new Map(sources.map((source) => [source.url, source])).values()]
    .filter((source) => hiringCue.test(source.content) && (!city || mentions(`${source.title}\n${source.content}`, city)) && !/linkedin\.com\/in\//i.test(source.url))
    .slice(0, limit);
}

export async function resolveLeadContacts({ leads, model, search, save, onProgress }: {
  leads: ScoutSource[]; model: LeadPeopleModel; search: Search; save(batch: ScoutDiscoveryBatch): Promise<void>; onProgress?: (message: string) => void;
}): Promise<{ domains: string[]; saved: number; namedOnly: NamedHiringContact[] }> {
  const domains: string[] = [];
  const namedOnly: NamedHiringContact[] = [];
  let saved = 0;
  async function confirm(lead: ScoutSource, person: z.infer<typeof leadPeopleSchema>["people"][number]): Promise<string | null> {
    const companySources = await search(`"${person.company_name}" official website`, { limit: 5 });
    const raw = await model.extractCompanyDetails(`Resolve only employer "${person.company_name}". Unknown facts stay null. Startup status requires an explicit company-specific statement.`, [...companySources, lead]);
    // The details step also returns an empty contacts list; only the company is read here.
    const details = companyDetailsSchema.safeParse(raw && typeof raw === "object" ? { companies: (raw as { companies?: unknown }).companies } : raw);
    const found = details.success ? details.data.companies[0] : undefined;
    if (!found) return null;
    if (!found.industry_tags.some((tag) => /^startup$/i.test(tag)) && found.evidence.some(({ quote }) => /\bstartup\b/i.test(companyBlock(quote, found.name)))) found.industry_tags.push("startup");
    const company = groundCompany(found, [...companySources, lead]);
    if (!company || legal(company.name) !== legal(person.company_name)) return null;
    let domain: string;
    try { domain = canonicalCompanyDomain(company.domain); } catch { return null; }
    // Scout's evidence rule has tied the name to its website (on its own site, or a page naming the domain);
    // the person's LinkedIn profile must then name the same company before anything is saved.
    const profiles = await search(`"${person.full_name}" ${person.company_name} LinkedIn`, { limit: 5 });
    const profile = profiles.find((source) => {
      try { canonicalLinkedinUrl(source.url); } catch { return false; }
      const text = `${source.title}\n${source.content}`;
      return mentions(text, person.full_name) && mentions(text, person.company_name);
    });
    if (!profile) return null;
    const seniority = senioritySchema.options.find((level) => titleSupportsSeniority(person.job_title, level)) ?? null;
    const profileText = `${profile.title}\n${profile.content}`;
    try {
      const batch = validateDiscoveryBatch({ companies: [company], contacts: [{
        company_domain: domain, full_name: person.full_name, job_title: person.job_title, seniority_level: seniority, email: null,
        linkedin_url: profile.url, location: null, is_alumni: null, alumni_college_name: null, alumni_graduation_year: null,
        evidence: [{ source_url: lead.url, quote: person.quote }, { source_url: profile.url, quote: profileText.slice(0, 400).trim() }],
      }] } as unknown as ScoutDiscoveryBatch, [lead, ...companySources, { ...profile, content: profileText }]);
      if (!batch.contacts.length) return null;
      await save(batch);
      return domain;
    } catch (error) {
      if (!(error instanceof ScoutError) || error.code !== "SCOUT_INVALID_EVIDENCE") throw error;
      return null;
    }
  }
  for (const lead of leads) {
    const people = leadPeopleSchema.safeParse(await model.extractLeadPeople(lead));
    if (!people.success) continue;
    // The quote must really be on the page and name the person.
    const person = people.data.people.find((row) => mentions(lead.content, row.quote) && mentions(row.quote, row.full_name));
    if (!person) continue;
    onProgress?.(`Confirming ${person.company_name} and ${person.full_name}'s profile.`);
    // Until a LinkedIn profile is confirmed, the page itself is the real outreach channel.
    const named: NamedHiringContact = { full_name: person.full_name, job_title: person.job_title, company_name: person.company_name, source_url: lead.url, source_title: lead.title, quote: person.quote };
    const domain = await confirm(lead, person);
    if (domain) { domains.push(domain); saved++; }
    else namedOnly.push(named);
  }
  return { domains, saved, namedOnly };
}
