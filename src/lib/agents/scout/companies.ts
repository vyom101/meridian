import { z } from "zod";
import { ScoutError } from "./errors";
import { publicSourceUrl } from "./evidence";
import { companyBlock, groundCompany } from "./company-grounding";
import { discoveredCompanySchema, type ScoutCard, type ScoutDiscoveryBatch, type ScoutFilters, type ScoutSource } from "./schemas";
import type { CompanyReadOptions, ScoutModel } from "./service";
import { headcountWithin, supportsHeadcountEvidence } from "./headcount";
import { canShowSourceLeads, unverifiedSourceLeads } from "./unverified";

export const companyCandidatesSchema = z.strictObject({ candidates: z.array(z.strictObject({
  name: z.string().trim().min(2).max(120), evidence: discoveredCompanySchema.shape.evidence,
})).max(4) });
export const companyDetailsSchema = z.strictObject({ companies: z.array(discoveredCompanySchema).max(1) });
export type RelatedCompany = { card: ScoutCard; reasons: string[] };
const key = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
const word = (text: string, value: string) => new RegExp(`(?:^|[^a-z0-9])${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^a-z0-9])`, "i").test(text);
const startup = (query: string) => /\bstartups?\b/i.test(query);
const unique = (cards: ScoutCard[]) => [...new Map(cards.map((card) => [card.company_id, card])).values()];
function publishedCompany(source: ScoutSource) {
  const url = new URL(publicSourceUrl(source.url));
  if (url.hostname !== "wellfound.com" || !/^\/company\/[^/]+(?:\/jobs)?\/?$/.test(url.pathname)) return null;
  const name = (source.title.match(/^Jobs at (.+?)(?::|$)/i)?.[1] ?? source.title.match(/^(.+?) Careers -/i)?.[1])?.trim();
  if (!name || !word(source.content, name)) return null;
  return { name, evidence: [{ source_url: source.url, quote: source.content.slice(0, 1500) }] };
}
export function assessCompany(card: ScoutCard, filters: ScoutFilters, query: string) {
  const reasons: string[] = [], blocks = card.company_provenance?.map((proof) => companyBlock(proof.quote, card.company_name)).filter(Boolean) ?? [], evidence = blocks.join("\n");
  const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const localOpportunity = filters.company_location && filters.work_policy && !/\b(?:headquarter(?:ed|s)?|hq|based)\b/i.test(query)
    && blocks.some((quote) => {
      if (!word(quote, card.company_name) || !/\b(?:jobs|careers|role|work mode|position|opportunit(?:y|ies))\b/i.test(quote)) return false;
      const city = escaped(filters.company_location!), policy = escaped(filters.work_policy!);
      return new RegExp(`\\b${city}\\s*\\(\\s*${policy}\\s*\\)|\\bLocation:\\s*${city}\\b[^\\n]{0,100}Work Mode:\\s*${policy}\\b|\\b${policy}\\s+(?:from|in)\\s+${city}\\b`, "i").test(quote);
    });
  const context = localOpportunity ? `Published ${filters.work_policy} opportunity in ${filters.company_location}${card.company_location ? `; headquarters: ${card.company_location}` : "; headquarters unconfirmed"}.` : undefined;
  for (const [actual, requested, label] of [
    [card.company_location, filters.company_location, "company location"], [card.work_policy === "unknown" ? null : card.work_policy, filters.work_policy, "work policy"],
  ]) {
    if (!requested) continue;
    if (localOpportunity && (label === "company location" || (!actual || key(actual) === key(requested)))) continue;
    if (actual && key(actual) !== key(requested)) return { excluded: true, reasons };
    if (!actual || !word(evidence, requested)) reasons.push(`The requested ${requested} ${label} needs confirmation.`);
  }
  if (filters.headcount_range && (!headcountWithin(card.headcount_range, filters.headcount_range) || !supportsHeadcountEvidence(evidence, card.headcount_range))) reasons.push(`No saved evidence proves the requested ${filters.headcount_range} headcount.`);
  if (filters.industry && !card.industry_tags?.some((tag) => key(tag) === key(filters.industry!))) reasons.push(`The requested ${filters.industry} industry needs confirmation.`);
  if (startup(query) && (!card.industry_tags?.some((tag) => /^startups?$/i.test(tag)) || !/\bstartups?\b/i.test(evidence))) reasons.push("Startup status needs published confirmation.");
  if (!evidence) reasons.push("Public company evidence is missing.");
  return { excluded: false, reasons, context };
}

/** Discover names before requiring domains; only committed final lake records become results. */
export async function discoverCompanies({ query, filters, internal, model, search, save, read }: {
  query: string; filters: ScoutFilters; internal: ScoutCard[]; model: ScoutModel;
  search(query: string): Promise<ScoutSource[]>; save(batch: ScoutDiscoveryBatch): Promise<void>;
  read(filters: ScoutFilters, options?: CompanyReadOptions): Promise<ScoutCard[]>;
}) {
  const candidates = new Map<string, z.infer<typeof companyCandidatesSchema>["candidates"][number]>();
  let pool: ScoutSource[] = [], calls = 0, limited = false;
  const domains = new Set<string>();
  const relaxed = { ...filters, company_location: null, headcount_range: null, work_policy: null, industry: null };
  const localOptions = filters.company_location && filters.work_policy ? { companyEvidenceTerms: [filters.company_location, filters.work_policy] } : undefined;
  const savedLocal = localOptions ? await read(relaxed, localOptions) : [];
  const cached = unique([...internal, ...savedLocal]).flatMap((card) => { const assessment = assessCompany(card, filters, query); return !assessment.excluded && !assessment.reasons.length ? [{ ...card, ...(assessment.context ? { match_context: assessment.context } : {}) }] : []; });
  if (cached.length >= 5) return { filters, cards: cached, related_companies: [], used_external_search: false, discovery_limited: false, saved_match_count: cached.length, new_match_count: 0 };
  const tokens = [filters.company_location, filters.work_policy, filters.industry].filter(Boolean).map((value) => `"${value!.replace(/["\r\n]/g, " ")}"`).join(" ");
  const queries = [...new Set([`site:wellfound.com/company ${tokens || query}`, `${tokens || query} ${startup(query) ? "startup" : "company"} careers official website`])];
  async function lookup(text: string) {
    if (++calls > 6) throw new ScoutError("SCOUT_LIMIT_EXCEEDED", "Company discovery reached its search budget.");
    const sources = await search(text);
    pool = [...new Map([...sources, ...pool].map((source) => [source.url, source])).values()].slice(0, 60);
    return sources;
  }
  try {
    for (const text of queries) {
      const sources = await lookup(text);
      if (sources.length) {
        const explicit = sources.map(publishedCompany).filter((candidate) => candidate !== null);
        const score = (candidate: typeof explicit[number]) => {
          const text = candidate.evidence[0].quote.replaceAll(candidate.name, "");
          return Number(!!filters.company_location && word(text, filters.company_location)) * 2 + Number(!!filters.work_policy && word(text, filters.work_policy)) * 2 + Number(/\bstartups?\b/i.test(text));
        };
        explicit.sort((left, right) => score(right) - score(left));
        for (const candidate of explicit) if (candidates.size < 4) candidates.set(key(candidate.name), candidate);
        if (candidates.size >= 4) break;
        const parsed = companyCandidatesSchema.safeParse(await model.extractCompanyCandidates!(query, sources));
        if (!parsed.success) throw new ScoutError("SCOUT_MODEL_INVALID", "Scout could not read its company shortlist.");
        for (const candidate of parsed.data.candidates) {
          const valid = candidate.evidence.every((proof) => sources.some((source) => {
            if (source.url !== proof.source_url || !key(source.content).includes(key(proof.quote))) return false;
            if (!word(proof.quote, candidate.name)) {
              const heading = publishedCompany(source);
              if (!heading || key(heading.name) !== key(candidate.name) || !key(source.content.slice(0, 1500)).includes(key(proof.quote))) return false;
              proof.quote = source.content.slice(0, 1500);
            }
            return true;
          }));
          if (valid && candidates.size < 4) candidates.set(key(candidate.name), candidate);
        }
      }
      if (candidates.size >= 4) break;
    }
    for (const candidate of candidates.values()) {
      const text = `"${candidate.name.replace(/["\r\n]/g, " ")}" official website headquarters ${filters.company_location ?? ""}`;
      const sources = await lookup(text);
      const original = pool.filter((source) => candidate.evidence.some((proof) => proof.source_url === source.url)).slice(0, 2);
      const evidence = [...new Map([...original, ...sources].map((source) => [publicSourceUrl(source.url), source])).values()].slice(0, 10);
      if (!sources.length) continue;
      const raw = await model.extractCompanyDetails!(`Resolve only employer "${candidate.name}" for this request: ${query}. Unknown facts stay null. Headquarters/location must describe the company, not merely the location of a job. A hybrid job can evidence a hybrid opportunity; do not turn hybrid technology into a work policy. Startup status requires an explicit company-specific statement.`, evidence);
      // Preserve literal headings when the model quotes only metadata from a
      // company-specific page. This does not add facts absent from the source.
      const identity = companyDetailsSchema.safeParse(raw && typeof raw === "object" ? { companies: (raw as ScoutDiscoveryBatch).companies } : raw);
      if (!identity.success) throw new ScoutError("SCOUT_MODEL_INVALID", "Scout could not read company details.");
      for (const company of identity.data.companies) {
        if (!company.industry_tags.some((tag) => /^startup$/i.test(tag)) && company.evidence.some(({ quote }) => /\b(?:is\s+(?:an?\s+)?(?:\w+\s+){0,3}|fintech\s+|saas\s+|ai\s+|technology\s+)startup\b/i.test(companyBlock(quote, company.name)))) company.industry_tags.push("startup");
      }
      const batch = { companies: identity.data.companies.flatMap((company) => { const grounded = groundCompany(company, evidence); return grounded ? [grounded] : []; }), contacts: [] };
      const company = batch.companies.find((company) => key(company.name) === key(candidate.name));
      if (!company) continue;
      await save({ companies: [company], contacts: [] });
      domains.add(company.domain);
    }
  } catch (error) {
    if (!canShowSourceLeads(error) && (!(error instanceof ScoutError) || !["SCOUT_MODEL_UNAVAILABLE", "SCOUT_DISCOVERY_FAILED"].includes(error.code))) throw error;
    limited = true;
  }
  const exact = await read(filters);
  const related = domains.size ? await read(relaxed, { companyDomains: [...domains] }) : [];
  const finalLocal = localOptions ? await read(relaxed, localOptions) : [];
  const cards: ScoutCard[] = [], related_companies: RelatedCompany[] = [];
  for (const card of unique([...exact, ...related, ...finalLocal])) {
    const assessment = assessCompany(card, filters, query);
    if (assessment.excluded) continue;
    if (assessment.reasons.length) related_companies.push({ card, reasons: assessment.reasons });
    else cards.push({ ...card, ...(assessment.context ? { match_context: assessment.context } : {}) });
  }
  const saved = new Set([...internal, ...savedLocal].map((card) => card.company_id));
  const saved_match_count = cards.filter((card) => saved.has(card.company_id)).length;
  const covered = new Set([...cards, ...related_companies.map(({ card }) => card)].flatMap((card) => card.company_provenance?.map((proof) => publicSourceUrl(proof.source_url)) ?? []));
  return { filters, cards, related_companies, used_external_search: calls > 0, discovery_limited: limited || candidates.size >= 4,
    unverified_leads: unverifiedSourceLeads(pool.filter((source) => !covered.has(publicSourceUrl(source.url)))),
    saved_match_count, new_match_count: cards.length - saved_match_count,
    ...(limited ? { discovery_notice: "Some provider checks could not finish. Review the available records and public source links." } : {}),
  };
}
