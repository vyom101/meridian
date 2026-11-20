import { z } from "zod";
import { canonicalAlumniCollege, sameAlumniCollege } from "./college";
import { canonicalLinkedinUrl, publicSourceUrl, supportsAlumni, supportsEmployment, titleSupportsSeniority, withProfileHeading } from "./evidence";
import { ScoutError } from "./errors";
import { senioritySchema, sourceDocumentSchema, type ScoutCard, type ScoutFilters, type ScoutSource } from "./schemas";
import { parseHeadcount } from "./headcount";
import { matchesCompanyName, matchesLocation } from "./filter-matching";

const text = z.string().trim().min(1).max(200);
export const alumniCandidateBatchSchema = z.strictObject({ candidates: z.array(z.strictObject({
  full_name: text, job_title: text, company_name: text, linkedin_url: z.url().max(2000),
  college_name: text, location: text.nullable(), seniority_level: senioritySchema,
  evidence: z.array(z.strictObject({ source_url: z.url().max(2000), quote: z.string().trim().min(3).max(1500) })).min(1).max(3),
})).max(6) });
export type AlumniCandidate = z.infer<typeof alumniCandidateBatchSchema>["candidates"][number];

/** A sourced person shortlist, never a contact result until the employer is resolved and saved. */
export function validateAlumniCandidates(value: unknown, rawSources: ScoutSource[], filters: ScoutFilters): AlumniCandidate[] {
  const parsed = alumniCandidateBatchSchema.safeParse(value);
  if (!parsed.success || rawSources.length > 10) throw new ScoutError("SCOUT_INVALID_EVIDENCE", "Scout could not verify its alumni shortlist.");
  const sources = new Map(rawSources.map((value) => { const source = sourceDocumentSchema.parse(value); return [publicSourceUrl(source.url), source]; }));
  const verified = new Map<string, AlumniCandidate>();
  for (const candidate of parsed.data.candidates) {
    try {
      const linkedin = canonicalLinkedinUrl(candidate.linkedin_url);
      const quotes = candidate.evidence.map(({ source_url, quote }) => {
        const source = sources.get(publicSourceUrl(source_url));
        if (!source || !normalize(source.content).includes(normalize(quote))) throw Error("Unsupported quote");
        return { text: withProfileHeading(quote, source, candidate.full_name, linkedin), source };
      });
      const quoted = quotes.map((quote) => quote.text).join("\n");
      const links = quoted.match(/https:\/\/(?:(?:www|[a-z]{2,3})\.)?linkedin\.com\/in\/[a-z\d_-]+/gi) ?? [];
      const linked = links.some((url) => canonicalLinkedinUrl(url) === linkedin) || quotes.some(({ source }) => {
        try { return canonicalLinkedinUrl(source.url) === linkedin; } catch { return false; }
      });
      if (!linked || !quotes.some(({ text }) => supportsEmployment(text, candidate.full_name, candidate.job_title, candidate.company_name))) continue;
      if (!supportsAlumni(candidate.full_name, candidate.college_name, linkedin, quotes)) continue;
      if (filters.college_name && !sameAlumniCollege(candidate.college_name, filters.college_name)) continue;
      if (filters.company_name && !matchesCompanyName(candidate.company_name, filters.company_name)) continue;
      const employerWithoutTerm = candidate.company_name.replace(/\(?\s*\d{4}\s*[-–—/]\s*\d{2,4}\s*\)?/g, "").trim();
      if (sameAlumniCollege(employerWithoutTerm, candidate.college_name) || /\b(?:student|club|council|chapter|committee|society)\b/i.test(`${candidate.company_name} ${candidate.job_title}`)) continue;
      if (!titleSupportsSeniority(candidate.job_title, candidate.seniority_level)) continue;
      if (filters.seniority_level && !(filters.seniority_level === "vp_plus" ? ["vp", "cxo"].includes(candidate.seniority_level) : candidate.seniority_level === filters.seniority_level)) continue;
      if (candidate.location && !normalize(quoted).includes(normalize(candidate.location))) continue;
      if (filters.person_location && !matchesLocation(candidate.location, filters.person_location)) continue;
      verified.set(linkedin, { ...candidate, linkedin_url: linkedin, evidence: quotes.map(({ text, source }) => ({ source_url: source.url, quote: text })) });
    } catch { /* Unsupported search hits are omitted, never promoted to verified alumni. */ }
  }
  return [...verified.values()];
}
const normalize = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
const searchTerm = (value: string) => value.replace(/["\r\n]/g, " ").trim();
export function alumniSearchQuery(filters: ScoutFilters, broader = false) {
  // Retrieval vocabulary mirrors the titles titleSupportsSeniority accepts. A wider
  // query only finds more profiles; each published title is still verified.
  const seniority = ({ vp_plus: '("Vice President" OR VP OR founder OR CEO OR CTO OR CFO)', vp: '("Vice President" OR VP)', cxo: '(founder OR CEO OR CTO OR CFO)', director: 'director', manager: '(manager OR "head of" OR lead)', recruiter: '(recruiter OR "talent acquisition" OR "human resources" OR HR)', ic: '' } as const)[filters.seniority_level ?? "ic"];
  const college = canonicalAlumniCollege(filters.college_name ?? "");
  // A broader retrieval phrase never becomes a matching alias: the evidence must still name the exact institution.
  const school = broader && sameAlumniCollege(college, "SFIT") ? "St. Francis Institute" : college;
  // "alumni" disproportionately retrieves association officers and students.
  // Retrieve individual profiles by school/city; education and professional
  // employment still have to be proven from the returned excerpts.
  return [`site:linkedin.com/in/`, `"${searchTerm(school)}"`, filters.company_name ? `"${searchTerm(filters.company_name)}"` : sectorSearchTerm(filters.industry), seniority, searchTerm(filters.person_location ?? ""), broader && school === college ? '"Experience"' : ""].filter(Boolean).join(" ");
}
export function alumniEmployerQuery(candidate: AlumniCandidate) {
  return `"${searchTerm(candidate.company_name)}" official website careers contact published work email`.slice(0, 2000);
}

/**
 * Words that identify an employer sector in a company's name or tags. "banks", "banking" and
 * "bank" all mean bank; "startups" means startup.
 */
export function sectorTerms(industry: string): string[] {
  const value = industry.toLowerCase().replace(/[^a-z0-9 +&-]/g, " ").replace(/\s+/g, " ").trim();
  if (!value) return [];
  if (/^start-?ups?$/.test(value)) return ["startup"];
  if (/\bbank/.test(value)) return ["bank"];
  if (/fin-?tech/.test(value)) return ["fintech"];
  if (/^(?:it|software|tech|technology)(?: services| companies| company)?$/.test(value)) return ["software", "technolog", "it services"];
  return [value.replace(/ (?:companies|company|firms?|sector|industry)$/, "").replace(/(?:ing|s)$/, "")].filter((term) => term.length >= 3);
}

/**
 * Does this alumnus's employer belong to the requested sector? A startup needs a published
 * startup tag or a known size of 200 or fewer; other sectors need the word in the company's
 * name (for example "HDFC Bank") or one of its saved tags.
 */
export function employerInSector(card: Pick<ScoutCard, "company_name" | "industry_tags" | "headcount_range">, industry: string): boolean {
  const terms = sectorTerms(industry);
  if (!terms.length) return true;
  const tags = (card.industry_tags ?? []).map((tag) => tag.toLowerCase());
  if (terms[0] === "startup") {
    const size = parseHeadcount(card.headcount_range);
    return tags.some((tag) => tag.includes("startup")) || (!!size && size.max <= 200);
  }
  const name = card.company_name.toLowerCase();
  return terms.some((term) => name.includes(term) || tags.some((tag) => tag.includes(term)));
}

/** Retrieval words for a sector in an alumni profile search. */
export function sectorSearchTerm(industry: string | null): string {
  if (!industry) return "";
  const terms = sectorTerms(industry);
  return terms[0] === "startup" ? '(startup OR "co-founder" OR "founding")' : terms.length ? `(${terms.map((term) => term.includes(" ") ? `"${term}"` : term).join(" OR ")})` : "";
}

/**
 * Should an unverified public result be shown for an alumni request? Current students and
 * college staff are not working alumni, and when an employer or sector was asked for, the
 * result must at least mention it. Unverified results are leads to check, not matches.
 */
export function alumniLeadFits(lead: { title: string; excerpt: string }, filters: Pick<ScoutFilters, "company_name" | "industry">): boolean {
  const heading = lead.title.toLowerCase();
  if (/\b(?:student at|students? of|studying at|attending|pursuing|undergraduate at|fresher at)\b/.test(heading)) return false;
  if (/\b(?:professor|lecturer|faculty|principal at|head of [^|,]*department|hod)\b/.test(heading)) return false;
  const text = `${lead.title} ${lead.excerpt}`.toLowerCase();
  if (filters.company_name) return text.includes(filters.company_name.toLowerCase().trim());
  if (filters.industry) {
    const terms = sectorTerms(filters.industry);
    if (terms[0] === "startup") return /\b(?:start-?ups?|founder|co-founder|founding)\b/.test(text);
    return terms.some((term) => text.includes(term));
  }
  return true;
}
