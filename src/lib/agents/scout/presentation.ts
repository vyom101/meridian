import type { DashboardCommandItem, DashboardCommandResult } from "../../dashboard/types";
import type { CombinedScoutResult } from "./combined-schemas";
import type { ScoutCard } from "./schemas";
import type { UnverifiedScoutLead } from "./unverified";

export function scoutUnverifiedItems(leads: UnverifiedScoutLead[] = []): DashboardCommandItem[] {
  return leads.map((lead) => ({ id: lead.id, title: lead.title, subtitle: "Public web result · Not verified",
    detail: `${lead.reason}${lead.excerpt ? ` ${lead.excerpt}` : ""}`, badge: "Unverified web lead", matchStatus: "needs_review",
    href: lead.source_url, sources: [{ url: lead.source_url, title: lead.title }] }));
}

export function scoutResultSources(card: ScoutCard) {
  return [...(card.company_provenance ?? []), ...(card.contact_provenance ?? [])]
    .filter((entry, index, all) => all.findIndex((other) => other.source_url === entry.source_url) === index)
    .slice(0, 6).map((entry) => ({ url: entry.source_url, title: "Public evidence", quote: entry.quote.slice(0, 1000) }));
}
export function scoutCompanyItem(card: ScoutCard, reasons: string[] = []): DashboardCommandItem {
  return { id: `company:${card.company_id}`, title: card.company_name, subtitle: card.company_domain ?? "Saved company",
    detail: `${card.match_context ?? `${card.company_location ?? "Company location unconfirmed"} · ${card.work_policy ?? "Work policy unconfirmed"}`} · ${card.headcount_range ?? "Size unconfirmed"}${reasons.length ? ` · ${reasons.join(" ")}` : ""}`,
    badge: reasons.length ? "Needs review · not an exact match" : "Verified company match", recordKind: "company", matchStatus: reasons.length ? "needs_review" : "exact",
    ...(card.company_domain ? { href: `https://${card.company_domain}` } : {}), sources: scoutResultSources(card),
  };
}
export function scoutContactItem(card: ScoutCard, alumni = false): DashboardCommandItem {
  return {
    id: `${alumni ? "alumni" : "contact"}:${card.company_id}:${card.contact_id}`,
    title: card.contact_name ?? card.company_name, subtitle: `${card.title ?? "Contact"} · ${card.company_name}`,
    detail: alumni ? `${card.person_location ?? "Person location not published"} · Alumni: ${card.alumni_college_name ?? "College unknown"}` : `${card.headcount_range ?? "Size unknown"} · ${card.work_policy ?? "Work policy unknown"} · ${card.person_location ?? card.company_location ?? "Location unknown"}${card.is_alumni ? ` · Alumni: ${card.alumni_college_name ?? "College unknown"}` : " · No alumni relationship evidenced"}`,
    badge: alumni ? "Sourced alumni" : card.action?.type === "email" ? "Published work email" : "LinkedIn contact",
    recordKind: alumni ? "alumni" : "contact", matchStatus: "exact", ...(card.action ? { href: card.action.url } : {}), sources: scoutResultSources(card),
  };
}
/** "Email: …" first, else "LinkedIn", so a student always has an outreach channel to act on. */
function contactLine(card: ScoutCard) {
  const how = card.action?.type === "email" ? `email ${card.action.url.replace(/^mailto:/i, "")}` : card.action ? "LinkedIn" : "no outreach channel yet";
  return `${card.contact_name}${card.title ? ` (${card.title})` : ""} · ${how}`;
}
export function formatCombinedScoutResult(found: CombinedScoutResult): DashboardCommandResult {
  // Contacts at employers whose size or startup status isn't published are still useful:
  // show them, clearly marked, rather than hiding who to contact.
  const exactIds = new Set([...found.contacts, ...found.jobs.flatMap((entry) => entry.contacts)].map((card) => card.contact_id));
  const reviewContacts = [...new Map(found.uncertain.flatMap(({ company }) => company?.contact_id && company.action && !exactIds.has(company.contact_id) ? [[company.contact_id, company] as const] : [])).values()];
  const items: DashboardCommandItem[] = [
    ...found.jobs.map(({ job, company, contacts }): DashboardCommandItem => ({
      id: job.id, title: job.title, subtitle: job.companyName,
      detail: `${job.location ?? "Location unknown"} · ${job.workPolicy ?? "Work policy unknown"} · ${company.headcount_range ?? "Size unknown"}${contacts.length ? ` · Contact: ${contacts.map(contactLine).join("; ")}` : ""}`,
      badge: "Job match", recordKind: "job", matchStatus: "exact", href: job.applyUrl,
      sources: [{ url: job.sourceUrl, title: job.source }, ...scoutResultSources(company)].slice(0, 6),
    })),
    ...[...new Map([...found.contacts, ...found.jobs.flatMap((entry) => entry.contacts)].map((card) => [card.contact_id, card])).values()].map((card) => scoutContactItem(card)),
    // Named on the job page itself: real, quoted, but no email or LinkedIn found, so the page is the way in.
    ...(found.named_contacts ?? []).map((person, index): DashboardCommandItem => ({
      id: `named:${index}:${person.source_url}`, title: person.full_name, subtitle: `${person.job_title} · ${person.company_name}`,
      detail: `Named on the job page: “${person.quote}”. No published email or LinkedIn profile was found, so reach them through the job page.`,
      badge: "Hiring contact on the job page", recordKind: "contact", matchStatus: "needs_review", href: person.source_url, sources: [{ url: person.source_url, title: person.source_title }],
    })),
    ...found.alumni.map((card) => scoutContactItem(card, true)),
    ...found.uncertain.map(({ job, company, reasons }, index): DashboardCommandItem => ({
      id: job?.id ?? `review:${company?.company_id ?? index}:${company?.contact_id ?? ""}`, title: job?.title ?? company?.company_name ?? "Saved related record",
      subtitle: job?.companyName ?? company?.company_name ?? "Unverified criteria", detail: `${company?.contact_id && company.action ? `Contact: ${contactLine(company)}. ` : ""}${reasons.join(" ")}`,
      badge: "Needs review · not an exact match", recordKind: job ? "job" : "company", matchStatus: "needs_review",
      ...(job ? { href: job.applyUrl } : {}), sources: [...(job ? [{ url: job.sourceUrl, title: job.source }] : []), ...(company ? scoutResultSources(company) : [])].slice(0, 6),
    })),
    ...reviewContacts.map((card) => ({ ...scoutContactItem(card), id: `review-contact:${card.company_id}:${card.contact_id}`, badge: `${card.action?.type === "email" ? "Published work email" : "LinkedIn contact"} · company criteria need review`, matchStatus: "needs_review" as const })),
    ...scoutUnverifiedItems(found.unverified_leads),
  ];
  return {
    kind: "discovery", title: "Jobs, contacts and alumni", mode: "live",
    message: `${found.jobs.length} exact job matches, ${found.contacts.length} sourced company contacts and ${found.alumni.length} alumni matches. ${found.uncertain.length ? `${found.uncertain.length} related records need review and are shown separately. ` : ""}${found.named_contacts?.length ? `${found.named_contacts.length} hiring ${found.named_contacts.length === 1 ? "contact is" : "contacts are"} named on job pages (no email or LinkedIn published). ` : ""}${found.unverified_leads?.length ? `${found.unverified_leads.length} unverified web leads are also shown with source links. ` : ""}${found.reasons.join(" ")}${found.reasons.length ? " " : ""}Verified matches come from saved records; unverified web leads need your review. Discovery is bounded and cannot establish every opening on the web.`,
    items: items.slice(0, 60),
  };
}
