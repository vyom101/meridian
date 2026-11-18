import { isIP } from "node:net";
import { getDomain } from "tldts";
import { ScoutError } from "./errors";
import { discoveryBatchSchema, sourceDocumentSchema, type ScoutDiscoveryBatch, type ScoutSource } from "./schemas";
import { supportsHeadcountEvidence } from "./headcount";

const invalid = () => new ScoutError("SCOUT_INVALID_EVIDENCE", "Discovery contained facts or contact channels that could not be verified against its public sources.");
function validHost(host: string) {
  return host.length <= 253 && !isIP(host) && !host.includes(":") && /^[a-z\d](?:[a-z\d.-]*[a-z\d])?\.[a-z]{2,63}$/i.test(host)
    && !host.split(".").some((part) => !part || part.length > 63 || part.startsWith("-") || part.endsWith("-"))
    && !/(?:^|\.)(?:localhost|local|internal|lan|home|invalid)$/i.test(host);
}
export function publicSourceUrl(value: string) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || (url.port && !["80", "443"].includes(url.port)) || !validHost(url.hostname)) throw invalid();
  url.hash = "";
  return url.toString();
}
export function canonicalCompanyDomain(value: string) {
  let url: URL;
  try { url = new URL(value.includes("://") ? value : `https://${value}`); }
  catch { throw invalid(); }
  const domain = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port || !validHost(domain) || !getDomain(domain, { allowPrivateDomains: true })
    || /(?:^|\.)(?:linkedin\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|github\.com|gmail\.com|outlook\.com|yahoo\.com)$/.test(domain)) throw invalid();
  return domain;
}
export function canonicalLinkedinUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw invalid(); }
  const match = url.pathname.match(/^\/in\/([a-z\d_-]{2,200})\/?$/i);
  if (url.protocol !== "https:" || url.username || url.password || url.port || !/^(?:(?:www|[a-z]{2,3})\.)?linkedin\.com$/i.test(url.hostname) || !match) throw invalid();
  return `https://www.linkedin.com/in/${match[1].toLowerCase()}`;
}
const normalize = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const numericSeparators = (value: string) => normalize(value).replace(/(\d)\s*[-–—]\s*(?=\d)/g, "$1-");
function contains(text: string, value: string) { return new RegExp(`(?:^|[^a-z0-9])${escaped(numericSeparators(value))}(?=$|[^a-z0-9])`, "i").test(numericSeparators(text)); }

/** Preserve a missing profile heading using an actual contiguous source excerpt. */
export function withProfileHeading(quote: string, source: ScoutSource, name: string, linkedin: string) {
  if (contains(quote, name)) return quote;
  try {
    const heading = normalize(source.content.split("\n")[0]).replace(/^#+\s*/, "");
    if (canonicalLinkedinUrl(source.url) !== linkedin || !new RegExp(`^${escaped(normalize(name))}(?=$|[^a-z0-9])`, "i").test(heading)) return quote;
    const excerpt = source.content.slice(0, 1500);
    return normalize(excerpt).includes(normalize(quote)) ? excerpt : quote;
  } catch { return quote; }
}

export function supportsEmployment(text: string, name: string, title: string, company: string) {
  if (![name, title, company].every((value) => contains(text, value))) return false;
  const role = escaped(normalize(title)), employer = escaped(normalize(company));
  return new RegExp(`${role}(?:\\s+(?:at|@)\\s+|[\\s.,·|—–:-]{1,12})${employer}(?=$|[^a-z0-9])`, "i").test(normalize(text))
    || new RegExp(`${employer}[\\s.,·|—–:-]{1,12}${role}(?=$|[^a-z0-9])`, "i").test(normalize(text))
    || normalize(title).endsWith(` at ${normalize(company)}`);
}
function supportsOfficialLeadership(text: string, source: ScoutSource, name: string, title: string, linkedin: string, domain: string) {
  const url = new URL(publicSourceUrl(source.url)), host = canonicalSourceHost(source.url);
  if (!(host === domain || host.endsWith(`.${domain}`)) || !/(?:^|\/)(?:about(?:-us)?|team|leadership)(?:\/|$)/i.test(url.pathname)) return false;
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.some((line, index) => {
    if (!/^#{1,6}\s/.test(line) || normalize(line.replace(/^#+\s*/, "")) !== normalize(name)) return false;
    const sectionIndex = lines.findLastIndex((line, before) => before < index && /^#{1,2}\s/.test(line));
    const section = lines[sectionIndex] ?? "";
    if (!/\b(?:leadership|founding team|team|board|management|founders)\b/i.test(section)) return false;
    const following = lines[index + 1] ?? "";
    const ownFollowingRole = normalize(following) === normalize(title);
    const priorMember = lines.slice(sectionIndex + 1, index).some((line) => /^#{3,6}\s/.test(line));
    const priorCardEnded = /\]\(https:\/\/(?:(?:www|[a-z]{2,3})\.)?linkedin\.com\/in\/[a-z\d_-]+\/?\)/i.test(lines[index - 2] ?? "");
    const conflictingRole = !ownFollowingRole && ["cxo", "vp", "director", "manager", "recruiter", "ic"].some((level) => titleSupportsSeniority(following, level));
    const ownPrecedingRole = normalize(lines[index - 1] ?? "") === normalize(title) && (!priorMember || priorCardEnded) && !conflictingRole;
    if (!ownFollowingRole && !ownPrecedingRole) return false;
    const nextHeading = lines.findIndex((line, after) => after > index && /^#{1,6}\s/.test(line));
    const block = lines.slice(index, nextHeading < 0 ? undefined : nextHeading).join("\n");
    return (block.match(/https:\/\/(?:(?:www|[a-z]{2,3})\.)?linkedin\.com\/in\/[a-z\d_-]+\/?/gi) ?? []).some((url) => canonicalLinkedinUrl(url) === linkedin);
  });
}
export function supportsAlumni(name: string, college: string, linkedin: string, quotes: { text: string; source: ScoutSource }[]) {
  const personalEducation = new RegExp(`${escaped(normalize(name))}(?:[\\s·|—–:-]+(?:(?:is|was|an?|the|proud|a)\\s+){0,4})(?:alumn(?:us|a|i)|graduat(?:e|ed)|studied|education|earned)\\b`, "i");
  return quotes.some(({ text, source }) => {
    if (!contains(text, college) || !/\b(?:alumn(?:us|a|i)|graduat(?:e|ed|ion)|education|studied|class of)\b/i.test(text)
      || /\bnot\s+(?:(?:an?|the)\s+)?(?:alumn(?:us|a|i)|graduat(?:e|ed)|studied)\b/i.test(text)) return false;
    if (personalEducation.test(normalize(text))) return true;
    try { return canonicalLinkedinUrl(source.url) === linkedin && quotes.some((quote) => quote.source.url === source.url && contains(quote.text, name)); }
    catch { return false; }
  });
}

export function validateDiscoveryBatch(value: unknown, rawSources: ScoutSource[]): ScoutDiscoveryBatch {
  const parsed = discoveryBatchSchema.safeParse(value);
  if (!parsed.success || rawSources.length > 10) throw invalid();
  const sources = rawSources.map((source) => sourceDocumentSchema.parse(source));
  const byUrl = new Map(sources.map((source) => [publicSourceUrl(source.url), source]));
  function verifiedQuotes(evidence: ScoutDiscoveryBatch["companies"][number]["evidence"]) {
    return evidence.map(({ source_url, quote }) => {
      let source: ScoutSource | undefined;
      try { source = byUrl.get(publicSourceUrl(source_url)); } catch { throw invalid(); }
      if (!source || !normalize(source.content).includes(normalize(quote))) throw invalid();
      return { text: quote, source };
    });
  }
  const batch = parsed.data;
  const companies = batch.companies.map((company) => {
    const domain = canonicalCompanyDomain(company.domain);
    const quotes = verifiedQuotes(company.evidence);
    const text = quotes.map((quote) => quote.text).join("\n");
    if (!quotes.some((quote) => {
      const host = canonicalSourceHost(quote.source.url);
      return contains(quote.text, company.name) && (host === domain || host.endsWith(`.${domain}`) || contains(quote.text, domain));
    })) throw invalid();
    if (company.headcount_range && !supportsHeadcountEvidence(text, company.headcount_range)) throw invalid();
    for (const field of [company.hq_location, ...company.industry_tags]) if (field !== null && !contains(text, field)) throw invalid();
    if (company.work_policy && company.work_policy !== "unknown" && !(company.work_policy === "onsite" ? /\bon[ -]?site\b/i.test(text) : contains(text, company.work_policy))) throw invalid();
    return { ...company, domain };
  });
  const byDomain = new Map(companies.map((company) => [company.domain, company]));
  const contacts = batch.contacts.map((contact) => {
    const domain = canonicalCompanyDomain(contact.company_domain);
    const company = byDomain.get(domain);
    if (!company) throw invalid();
    const linkedin = canonicalLinkedinUrl(contact.linkedin_url);
    const quotes = verifiedQuotes(contact.evidence).map(({ text, source }) => ({ text: withProfileHeading(text, source, contact.full_name, linkedin), source }));
    const text = quotes.map((quote) => quote.text).join("\n");
    if (!quotes.some((quote) => supportsEmployment(quote.text, contact.full_name, contact.job_title, company.name) || supportsEmployment(quote.text, contact.full_name, contact.job_title, domain)
      || supportsOfficialLeadership(quote.text, quote.source, contact.full_name, contact.job_title, linkedin, domain))) throw invalid();
    const publishedLinks = text.match(/https:\/\/(?:(?:www|[a-z]{2,3})\.)?linkedin\.com\/in\/[a-z\d_-]+(?:\/)?(?:\?[^\s)\]<>"']*)?/gi) ?? [];
    const linked = publishedLinks.some((url) => canonicalLinkedinUrl(url.replace(/[.,;]+$/, "")) === linkedin)
      || quotes.some(({ source }) => { try { return canonicalLinkedinUrl(source.url) === linkedin; } catch { return false; } });
    if (!linked) throw invalid();
    if (contact.email) {
      const email = contact.email.toLowerCase();
      const emailDomain = email.split("@")[1];
      if ((emailDomain !== domain && !emailDomain.endsWith(`.${domain}`)) || !quotes.some((quote) => publishedEmails(quote.text).includes(email) && contains(quote.text, contact.full_name))) throw invalid();
    }
    if (contact.location && !contains(text, contact.location)) throw invalid();
    if (contact.is_alumni === true && (!contact.alumni_college_name || !supportsAlumni(contact.full_name, contact.alumni_college_name, linkedin, quotes))) throw invalid();
    if (contact.alumni_college_name && !contains(text, contact.alumni_college_name)) throw invalid();
    if (contact.alumni_graduation_year !== null && !contains(text, String(contact.alumni_graduation_year))) throw invalid();
    if (contact.seniority_level && !titleSupportsSeniority(contact.job_title, contact.seniority_level)) throw invalid();
    return { ...contact, evidence: quotes.map(({ text, source }) => ({ source_url: source.url, quote: text })), company_domain: domain, linkedin_url: linkedin, email: contact.email?.toLowerCase() ?? null, is_alumni: contact.is_alumni === false ? null : contact.is_alumni };
  });
  return { companies, contacts };
}
function canonicalSourceHost(value: string) { return new URL(publicSourceUrl(value)).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, ""); }
function publishedEmails(text: string) {
  return (text.match(/[a-z\d.!#$%&'*+\/=?^_\x60{|}~-]+@[a-z\d](?:[a-z\d.-]*[a-z\d])?\.[a-z]{2,63}/gi) ?? []).map((email) => email.toLowerCase());
}
export function titleSupportsSeniority(title: string, level: string) {
  if (/\b(?:assistant|associate|deputy)\s+(?:vp|vice[ -]+president)\b|\bavp\b/i.test(title)) return false;
  const isVp = /\b(?:vp|vice[ -]+president)\b/i.test(title);
  if (/\b(?:chief|c[etfomiphrs]o|founder|co-founder|owner)\b/i.test(title) || (!isVp && /\bpresident\b/i.test(title))) return level === "cxo";
  if (isVp) return level === "vp";
  // Hiring roles count as recruiters for outreach even when titled "HR Manager", "Head of Talent" or "Talent Acquisition Lead".
  const ordered: [string, RegExp][] = [["recruiter", /\b(?:recruiter|recruitment|recruiting|talent|human resources|hr|people operations)\b/i], ["director", /\bdirector\b/i], ["manager", /\b(?:manager|head|lead)\b/i], ["ic", /\b(?:engineer|developer|analyst|designer|associate|specialist|scientist|consultant)\b/i]];
  return ordered.find(([, pattern]) => pattern.test(title))?.[0] === level;
}
