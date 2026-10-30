import { canonicalCompanyDomain, publicSourceUrl, validateDiscoveryBatch } from "./evidence";
import { matchesCompanyName } from "./filter-matching";
import { discoveryBatchSchema, type ScoutDiscoveryBatch, type ScoutSource } from "./schemas";

type Company = ScoutDiscoveryBatch["companies"][number];
const normalized = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function primarySection(text: string, name: string) {
  let end = text.search(/\b(?:recommended|related|similar|suggested|other)\s+(?:employers|companies|jobs|opportunities)\b/i);
  if (end < 0) end = text.length;
  for (const logo of text.matchAll(/\b\w[^.\n]{0,50}\s+company logo\b/gi)) {
    if (!matchesCompanyName(logo[0].replace(/\s+company logo$/i, ""), name)) end = Math.min(end, logo.index);
  }
  return text.slice(0, end);
}
export function companyBlock(quote: string, name: string) {
  if (!new RegExp(`^(?:(?:Jobs at|Careers at|About)\\s+)?${escape(name)}(?=$|[^a-z0-9])`, "i").test(quote.trim())) return "";
  return primarySection(quote, name);
}

/** Keep only facts that pass the original validator; never infer missing metadata. */
export function groundCompany(company: Company, sources: ScoutSource[]): Company | null {
  const byUrl = new Map(sources.map((source) => [publicSourceUrl(source.url), source]));
  const name = new RegExp(`(?:^|[^a-z0-9])${escape(company.name)}(?=$|[^a-z0-9])`, "i");
  let domain: string;
  try { domain = canonicalCompanyDomain(company.domain); } catch { return null; }
  const proofs = company.evidence.filter((proof) => {
    try { const source = byUrl.get(publicSourceUrl(proof.source_url)); return !!source && normalized(primarySection(source.content, company.name)).includes(normalized(proof.quote)); }
    catch { return false; }
  }).map((proof) => {
    // Keep the literal company heading with later metadata when a bounded,
    // contiguous official-page passage can carry both. Assessment can still
    // stop at related-company sections instead of trusting anonymous quotes.
    const source = byUrl.get(publicSourceUrl(proof.source_url))!;
    const host = new URL(source.url).hostname.toLowerCase();
    if (host !== domain && !host.endsWith(`.${domain}`)) return proof;
    const identity = name.exec(source.content);
    const metadata = new RegExp(escape(proof.quote).replace(/\s+/g, "\\s+"), "i").exec(source.content);
    if (!identity || !metadata) return proof;
    const start = identity.index + identity[0].length - company.name.length;
    const end = Math.max(start + company.name.length, metadata.index + metadata[0].length);
    if (metadata.index < start || end - start > 3000) return proof;
    return { source_url: source.url, quote: source.content.slice(start, end) };
  }).map((proof) => ({ ...proof, quote: companyBlock(proof.quote, company.name) || proof.quote }));
  const minimal = { ...company, headcount_range: null, hq_location: null, work_policy: null, industry_tags: [], evidence: proofs };
  function verified(value: unknown): Company | null {
    try { return validateDiscoveryBatch({ companies: [value], contacts: [] }, sources).companies[0]; }
    catch { return null; }
  }
  let grounded = verified(minimal);
  if (!grounded) {
    // A model may quote metadata while omitting the legal name in the page
    // heading. Recover a literal identity passage; retain other valid quotes.
    for (const source of sources) {
      const content = primarySection(source.content, company.name);
      const match = name.exec(content);
      if (!match) continue;
      const start = Math.max(0, match.index - 100);
      const identity = { source_url: source.url, quote: content.slice(start, start + 700) };
      grounded = verified({ ...minimal, evidence: [identity, ...proofs.filter((proof) => proof.source_url !== identity.source_url || proof.quote !== identity.quote)].slice(0, 6) });
      if (grounded) break;
    }
  }
  if (!grounded) return null;
  for (const field of ["headcount_range", "hq_location", "work_policy"] as const) {
    const accepted = verified({ ...grounded, [field]: company[field] });
    if (accepted) grounded = accepted;
  }
  for (const tag of new Set(company.industry_tags)) {
    const accepted = verified({ ...grounded, industry_tags: [...grounded.industry_tags, tag] });
    if (accepted) grounded = accepted;
  }
  return verified(grounded);
}

/** Repair optional company fields only; the original contact contract stays strict. */
export function groundDiscoveryCompanies(value: unknown, sources: ScoutSource[]): ScoutDiscoveryBatch {
  const parsed = discoveryBatchSchema.safeParse(value);
  if (!parsed.success) return validateDiscoveryBatch(value, sources);
  const companies = parsed.data.companies.flatMap((company) => {
    // Repair partially grounded records, never an entirely fabricated set of
    // citations. Preserve the original hard rejection for that case.
    const hasSourceQuote = company.evidence.some((proof) => {
      try { return sources.some((source) => publicSourceUrl(source.url) === publicSourceUrl(proof.source_url) && normalized(source.content).includes(normalized(proof.quote))); }
      catch { return false; }
    });
    if (!hasSourceQuote) validateDiscoveryBatch({ companies: [company], contacts: [] }, sources);
    const grounded = groundCompany(company, sources);
    return grounded ? [grounded] : [];
  });
  return validateDiscoveryBatch({ companies, contacts: parsed.data.contacts }, sources);
}
