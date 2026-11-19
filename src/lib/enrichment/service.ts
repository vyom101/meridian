import { canonicalCompanyDomain } from "../agents/scout/evidence";
import { companyBlock, groundCompany } from "../agents/scout/company-grounding";
import { companyDetailsSchema } from "../agents/scout/companies";
import { matchesCompanyName } from "../agents/scout/filter-matching";
import { ScoutError } from "../agents/scout/errors";
import type { ScoutDiscovery, ScoutModel } from "../agents/scout/service";
import type { ScoutDiscoveryBatch, ScoutSource } from "../agents/scout/schemas";
import type { EnrichmentOutcome, EnrichmentStore, EnrichmentTarget, EnrichmentUpdate } from "./store";

export type EnrichmentReport = { attempted: number; enriched: number; nothingNew: number; skipped: number; failed: number; stoppedEarly: boolean; companies: { name: string; outcome: EnrichmentOutcome; fields: string[] }[] };

const hostOf = (url: string) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
const onDomain = (url: string, domain: string) => { const host = hostOf(url); return host === domain || host.endsWith(`.${domain}`); };
/** "Acme Technologies Pvt. Ltd." and "Acme Technologies" are the same name; "Acme Partners" is not "Acme". */
export const legalName = (value: string) => value.toLowerCase().replace(/[^a-z0-9 ]+/g, " ")
  .replace(/\b(?:private|pvt|limited|ltd|inc|incorporated|llc|llp|corp|corporation|co|company|gmbh|plc)\b/g, " ").replace(/\s+/g, " ").trim();

/**
 * Background enrichment of companies already in the data lake. Only facts quoted
 * from a real public page survive Scout's evidence check, and only when the page
 * is about this exact company (its known domain, or its own official site).
 * Missing facts stay missing; nothing is guessed or overwritten.
 */
export function createCompanyEnrichment({ store, model, discovery, maxCompanies = 5, budgetMs = 200_000, now = () => Date.now(), dryRun = false, onProgress }: {
  store: Pick<EnrichmentStore, "targets" | "apply" | "record">; model: Required<Pick<ScoutModel, "extractCompanyDetails">>; discovery: ScoutDiscovery;
  maxCompanies?: number; budgetMs?: number; now?: () => number; dryRun?: boolean; onProgress?: (message: string) => void;
}) {
  async function enrichOne(target: EnrichmentTarget): Promise<{ outcome: EnrichmentOutcome; fields: string[] }> {
    // Very short names ("SIA", "TCS") match too many companies to identify without a known website.
    if (!target.domain && legalName(target.name).replace(/\s/g, "").length < 4) return { outcome: "unconfirmed_identity", fields: [] };
    const first = await attempt(target, `${target.domain ?? "official website"} company employees headquarters`);
    // Without a known website, identity needs the company's own site; one more search aimed at it.
    if (first.outcome !== "unconfirmed_identity" && first.outcome !== "no_sources" || target.domain) return first;
    const second = await attempt(target, "official site about us company");
    return second.outcome === "no_sources" ? first : second;
  }
  async function attempt(target: EnrichmentTarget, words: string): Promise<{ outcome: EnrichmentOutcome; fields: string[] }> {
    const hint = target.hqLocation ?? target.jobLocation?.split(",")[0]?.trim() ?? "";
    const query = `"${target.name.replace(/["\r\n]/g, " ")}" ${words} ${hint}`.replace(/\s+/g, " ").trim();
    const name = target.name.toLowerCase();
    const sources: ScoutSource[] = (await discovery.search(query, { limit: 5 })).filter((source) => `${source.title}\n${source.content}`.toLowerCase().includes(name));
    if (!sources.length) return { outcome: "no_sources", fields: [] };
    const raw = await model.extractCompanyDetails(`Resolve only employer "${target.name}"${target.domain ? ` (website ${target.domain})` : ""}. Find its team size (employee count or range), headquarters city, how it works (remote, hybrid or on-site) and whether it calls itself a startup. Unknown facts stay null. Headquarters must describe the company, not merely the location of a job. Startup status requires an explicit company-specific statement.`, sources);
    const parsed = companyDetailsSchema.safeParse(raw && typeof raw === "object" ? { companies: (raw as ScoutDiscoveryBatch).companies } : raw);
    if (!parsed.success) return { outcome: "failed", fields: [] };
    const found = parsed.data.companies[0];
    if (!found) return { outcome: "nothing_new", fields: [] };
    if (!found.industry_tags.some((tag) => /^startup$/i.test(tag)) && found.evidence.some(({ quote }) => /\b(?:is\s+(?:an?\s+)?(?:\w+\s+){0,3}|fintech\s+|saas\s+|ai\s+|technology\s+)startup\b/i.test(companyBlock(quote, found.name)))) found.industry_tags.push("startup");
    const grounded = groundCompany(found, sources);
    if (!grounded || !matchesCompanyName(grounded.name, target.name)) return { outcome: "unconfirmed_identity", fields: [] };
    // Without a known website, "Sia Partners" must not be taken for "SIA": the official name must match exactly.
    if (!target.domain && legalName(grounded.name) !== legalName(target.name)) return { outcome: "unconfirmed_identity", fields: [] };
    let domain: string;
    try { domain = canonicalCompanyDomain(grounded.domain); } catch { return { outcome: "unconfirmed_identity", fields: [] }; }
    // Same name is not enough: the domain must match the one we know, or the facts must come from the company's own site.
    if (target.domain ? domain !== target.domain : !sources.some((source) => onDomain(source.url, domain))) return { outcome: "unconfirmed_identity", fields: [] };
    const update: EnrichmentUpdate = {
      ...(!target.domain ? { domain } : {}),
      ...(grounded.headcount_range ? { headcountRange: grounded.headcount_range } : {}),
      ...(grounded.hq_location ? { hqLocation: grounded.hq_location } : {}),
      ...(grounded.work_policy && grounded.work_policy !== "unknown" ? { workPolicy: grounded.work_policy } : {}),
      addTags: grounded.industry_tags.map((tag) => /^startup$/i.test(tag) ? "Startup" : tag),
    };
    if (dryRun) {
      const would = [update.domain && !target.domain ? "domain" : "", update.headcountRange && !target.headcountRange ? "headcount" : "", update.hqLocation && !target.hqLocation ? "location" : "",
        update.workPolicy && (!target.workPolicy || target.workPolicy === "unknown") ? "work_policy" : "", ...(update.addTags ?? []).filter((tag) => !target.industryTags.some((t) => t.toLowerCase() === tag.toLowerCase())).map((tag) => `tag:${tag}`)].filter(Boolean);
      return { outcome: would.length ? "enriched" : "nothing_new", fields: would.map((field) => field === "headcount" ? `headcount=${update.headcountRange}` : field === "location" ? `location=${update.hqLocation}` : field === "work_policy" ? `work_policy=${update.workPolicy}` : field === "domain" ? `domain=${update.domain}` : field) };
    }
    const fields = await store.apply(target.id, update, grounded.evidence);
    return { outcome: fields.length ? "enriched" : "nothing_new", fields };
  }

  return {
    async run(): Promise<EnrichmentReport> {
      const started = now();
      const report: EnrichmentReport = { attempted: 0, enriched: 0, nothingNew: 0, skipped: 0, failed: 0, stoppedEarly: false, companies: [] };
      for (const target of await store.targets(maxCompanies)) {
        if (now() - started > budgetMs) { report.stoppedEarly = true; break; }
        onProgress?.(`Looking up ${target.name}.`);
        report.attempted++;
        let result: { outcome: EnrichmentOutcome; fields: string[] };
        try { result = await enrichOne(target); }
        catch (error) {
          // A provider outage or quota limit ends this run without marking the company as tried.
          if (error instanceof ScoutError && ["SCOUT_MODEL_UNAVAILABLE", "SCOUT_DISCOVERY_FAILED", "SCOUT_MISSING_CONFIGURATION", "SCOUT_LIMIT_EXCEEDED"].includes(error.code)) { report.attempted--; report.stoppedEarly = true; break; }
          result = { outcome: "failed", fields: [] };
        }
        if (!dryRun) await store.record(target.id, result.outcome, result.fields);
        report.companies.push({ name: target.name, ...result });
        if (result.outcome === "enriched") report.enriched++;
        else if (result.outcome === "nothing_new") report.nothingNew++;
        else if (result.outcome === "failed") report.failed++;
        else report.skipped++;
      }
      return report;
    },
  };
}
