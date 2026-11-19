import type { ScoutDiscoveryBatch } from "./schemas";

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
