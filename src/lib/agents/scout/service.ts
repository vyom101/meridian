import { foundContacts, matchingFoundContacts, type FoundContact, type ScoutProgress } from "./found";
import { isDeepStrictEqual } from "node:util";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { ScoutError } from "./errors";
import { canonicalCompanyDomain } from "./evidence";
import { bindAlumniScope, canonicalAlumniCollege, sameAlumniCollege } from "./college";
import { alumniEmployerQuery, alumniLeadFits, alumniSearchQuery, validateAlumniCandidates, type AlumniCandidate, employerInSector } from "./alumni";
import { discoverAlumni } from "./alumni-funnel";
import { discoverCompanies, type RelatedCompany } from "./companies";
import { matchesCompanyName, matchesLocation } from "./filter-matching";
import { parseSimpleAlumniFilters } from "./alumni-intent";
import { normalizeAlumniWording } from "./alumni-language";
import { canShowSourceLeads, isUnverifiedEvidence, mergeUnverifiedLeads, reviewDiscovery, reviewPublicDiscovery, unverifiedSourceLeads, type UnverifiedScoutLead } from "./unverified";
import { scoutFiltersSchema, scoutQuerySchema, scoutToolSchemas, type ScoutCard, type ScoutDiscoveryBatch, type ScoutFilters, type ScoutSource, type ScoutToolName } from "./schemas";

export type ScoutActor = { id: string; role: string | null; collegeName: string };
export type CompanyReadOptions = { companyDomains?: string[]; companyEvidenceTerms?: string[] };
export type ScoutStore = {
  readActor(userId: string): Promise<ScoutActor | null>;
  queryLake(filters: ScoutFilters, options?: CompanyReadOptions): Promise<ScoutCard[]>;
  upsertDiscoveries(userId: string, sourceQuery: string, batch: ScoutDiscoveryBatch): Promise<void>;
};
export type ScoutModel = {
  parseIntent(query: string, actor: Pick<ScoutActor, "role" | "collegeName">): Promise<unknown>;
  invokeTool<T>(name: ScoutToolName, args: unknown, execute: (args: unknown) => Promise<T>): Promise<T>;
  extractDiscoveries(query: string, sources: ScoutSource[]): Promise<unknown>;
  extractAlumniCandidates?(query: string, sources: ScoutSource[]): Promise<unknown>;
  extractCompanyCandidates?(query: string, sources: ScoutSource[]): Promise<unknown>;
  extractCompanyDetails?(query: string, sources: ScoutSource[]): Promise<unknown>;
  /** Named hiring people on a public job page (see lead-contacts.ts). */
  extractLeadPeople?(source: ScoutSource): Promise<unknown>;
};
export type ScoutDiscovery = { supportsPagination?: boolean; search(query: string, options?: { limit: 5 | 10; page?: 1 | 2 }): Promise<ScoutSource[]> };

export type ScoutResult = { filters: ScoutFilters; cards: ScoutCard[]; related_companies?: RelatedCompany[]; unverified_leads?: UnverifiedScoutLead[]; review_incomplete?: boolean; used_external_search: boolean; discovery_limited: boolean; saved_match_count: number; new_match_count: number; discovery_notice?: string };
function matchCounts(cards: ScoutCard[], internal: ScoutCard[]) {
  const key = (card: ScoutCard) => card.contact_id ? `person:${card.contact_id}` : `company:${card.company_id}`;
  const saved = new Set(internal.map(key));
  const savedCount = cards.filter((card) => saved.has(key(card))).length;
  return { saved_match_count: savedCount, new_match_count: cards.length - savedCount };
}
const ScoutState = Annotation.Root({
  userId: Annotation<string>(), value: Annotation<unknown>(), query: Annotation<string>(), actor: Annotation<ScoutActor>(),
  filters: Annotation<ScoutFilters>(), internal: Annotation<ScoutCard[]>(), cards: Annotation<ScoutCard[]>(),
  firstSources: Annotation<ScoutSource[]>(), sources: Annotation<ScoutSource[]>(), batch: Annotation<ScoutDiscoveryBatch>(),
  externalCalls: Annotation<number>(), savedCompanies: Annotation<number>(), savedContacts: Annotation<number>(),
  discovered: Annotation<Map<string, string>>(), enrichmentTargets: Annotation<[string, string][]>(), enrichmentIndex: Annotation<number>(),
  result: Annotation<ScoutResult>(),
  boundFilters: Annotation<ScoutFilters | undefined>(),
  maxExternalCalls: Annotation<number>(), requireContact: Annotation<boolean>(),
  alumniCandidates: Annotation<AlumniCandidate[]>(), alumniIndex: Annotation<number>(), alumniLimited: Annotation<boolean>(),
  alumniFallbackUsed: Annotation<boolean>(),
  unverifiedLeads: Annotation<UnverifiedScoutLead[]>({ reducer: (left, right) => mergeUnverifiedLeads(left, right), default: () => [] }),
  stopReview: Annotation<boolean>({ default: () => false, reducer: (left, right) => left || right }),
  publicSources: Annotation<ScoutSource[]>({ default: () => [], reducer: (left, right) => [...new Map([...left, ...right].map((source) => [source.url, source])).values()].slice(0, 60) }),
});
type ScoutStateValue = typeof ScoutState.State;

const peopleRoles: Record<string, string> = {
  cxo: 'founder OR "co-founder" OR CEO', vp_plus: 'founder OR CEO OR VP OR director', vp: 'VP OR "vice president"',
  director: 'director OR head', manager: 'manager OR head', recruiter: 'recruiter OR HR OR "talent acquisition"', ic: 'engineer OR developer',
};
/**
 * A search aimed only at people's LinkedIn profiles at one company. Ordinary searches for
 * "HR at <company>" mostly return the company's job ads; profile results name the person,
 * their title and employer, which is the evidence a contact needs.
 */
export function linkedinPeopleQuery(company: string, filters: Pick<ScoutFilters, "seniority_level" | "college_name" | "person_location">): string {
  const clean = (value: string) => value.replace(/["()]/g, " ").replace(/\s+/g, " ").trim();
  const roles = peopleRoles[filters.seniority_level ?? ""] ?? 'recruiter OR HR OR "talent acquisition" OR founder';
  // Profiles only: mixing in other sites (even an email domain) lets job ads crowd out people.
  // Published work emails come from the company's own pages, which the first search covers.
  return [`site:linkedin.com/in "${clean(company)}"`, `(${roles})`, filters.college_name ? `"${clean(filters.college_name)}"` : "", filters.person_location ? clean(filters.person_location) : ""].filter(Boolean).join(" ").slice(0, 400);
}

/**
 * A request about one named company ("HR at Acme") first finds that company's own site, so its
 * domain is known and the LinkedIn people search can run. The student's wording would mostly
 * return job boards that never establish the company.
 */
export function companyFirstQuery(filters: Pick<ScoutFilters, "company_name" | "company_location" | "is_alumni">): string | null {
  if (!filters.company_name || filters.is_alumni) return null;
  const name = filters.company_name.replace(/["()]/g, " ").replace(/\s+/g, " ").trim();
  return [`"${name}"`, "official website about careers", filters.company_location ?? ""].filter(Boolean).join(" ").slice(0, 300);
}

export function createScoutService({ store, model, discovery, onProgress }: { store: ScoutStore; model: ScoutModel; discovery: ScoutDiscovery; onProgress?: ScoutProgress }) {
  // Model arguments can never replace identity, filters, or a tool's result.
  async function invoke<T>(name: ScoutToolName, args: unknown, execute: () => Promise<T>, found?: FoundContact[]): Promise<T> {
    const expected = scoutToolSchemas[name].parse(args);
    let called = false;
    let completed = false;
    let failed = false;
    let failure: unknown;
    let result!: T;
    await model.invokeTool(name, structuredClone(expected), async (received) => {
      const actual = scoutToolSchemas[name].safeParse(received);
      if (called || !actual.success || !isDeepStrictEqual(actual.data, expected)) {
        failed = true; failure = new ScoutError("SCOUT_INVALID_TOOL", "The tool arguments did not match the bound search."); throw failure;
      }
      called = true;
      if (name === "query_central_datalake") onProgress?.("Checking saved data lake records.");
      if (name === "search_external_companies_and_jobs" || name === "enrich_person_contact") onProgress?.("Checking public web sources for the requested criteria.");
      try { result = await execute(); completed = true; return result; }
      catch (error) { failed = true; failure = error; throw error; }
    });
    if (failed) throw failure;
    if (!called || !completed) throw new ScoutError("SCOUT_INVALID_TOOL", "The agent skipped or did not await a required Scout tool.");
    if ((name === "search_external_companies_and_jobs" || name === "enrich_person_contact") && Array.isArray(result)) onProgress?.(`Read ${result.length} public source page${result.length === 1 ? "" : "s"}; checking requested criteria.`);
    if (name === "upsert_to_datalake") {
      const batch = expected as ScoutDiscoveryBatch;
      onProgress?.(`Saved ${batch.companies.length} compan${batch.companies.length === 1 ? "y" : "ies"} and ${batch.contacts.length} contact${batch.contacts.length === 1 ? "" : "s"} with verified evidence to the data lake.`, found ?? foundContacts(batch));
    }
    return result;
  }
  async function queryLake(filters: ScoutFilters, options?: CompanyReadOptions) {
    try {
      // For alumni, the employer's sector is matched here (name or tags), not by an exact saved tag.
      const cards = await store.queryLake(filters.is_alumni && filters.industry ? { ...filters, industry: null } : filters, options);
      return filters.is_alumni ? cards.filter((card) => card.is_alumni === true && card.contact_id && card.action && card.contact_provenance?.length
        && (!filters.industry || employerInSector(card, filters.industry))
        && (!filters.college_name || sameAlumniCollege(card.alumni_college_name ?? "", filters.college_name))
        && (!filters.seniority_level || (filters.seniority_level === "vp_plus" ? ["vp", "cxo"].includes(card.seniority_level ?? "") : card.seniority_level === filters.seniority_level))
        && (!filters.company_name || matchesCompanyName(card.company_name, filters.company_name))
        && (!filters.person_location || matchesLocation(card.person_location, filters.person_location))) : cards;
    }
    catch { throw new ScoutError("SCOUT_LAKE_READ_FAILED", "The data lake could not be searched. Check the database and retry."); }
  }
  async function search(state: ScoutStateValue, query: string, limit: 5 | 10 = 5, page: 1 | 2 = 1) {
    if (state.externalCalls >= state.maxExternalCalls) throw new ScoutError("SCOUT_LIMIT_EXCEEDED", "Discovery exceeded its search limit.");
    let sources: ScoutSource[];
    try { sources = await discovery.search(query, { limit, page }); }
    catch (error) { if (error instanceof ScoutError) throw error; throw new ScoutError("SCOUT_DISCOVERY_FAILED", "The public search provider could not complete discovery. Retry after checking its connection and quota."); }
    if (sources.length > limit) throw new ScoutError("SCOUT_LIMIT_EXCEEDED", "Discovery returned too many sources.");
    return sources;
  }
  async function writeBatch(state: ScoutStateValue) {
    const { batch } = state;
    if (!batch.companies.length && !batch.contacts.length) return {};
    const savedCompanies = state.savedCompanies + batch.companies.length;
    const savedContacts = state.savedContacts + batch.contacts.length;
    if (savedCompanies > 20 || savedContacts > 40) throw new ScoutError("SCOUT_LIMIT_EXCEEDED", "Discovery exceeded its record limit.");
    await invoke("upsert_to_datalake", batch, async () => {
      try { await store.upsertDiscoveries(state.userId, state.query, batch); }
      catch { throw new ScoutError("SCOUT_WRITE_FAILED", "Discovered records could not be saved. No unsaved search result was returned."); }
    }, matchingFoundContacts(batch, state.filters));
    const discovered = new Map(state.discovered);
    for (const company of batch.companies) discovered.set(company.domain, company.name);
    return { savedCompanies, savedContacts, discovered };
  }
  const graph = new StateGraph(ScoutState)
    .addNode("validate_actor", async ({ userId, value }) => {
      z.uuid().parse(userId);
      const query = scoutQuerySchema.parse(value);
      let actor: ScoutActor | null;
      try { actor = await store.readActor(userId); }
      catch { throw new ScoutError("SCOUT_LAKE_READ_FAILED", "The saved account could not be loaded."); }
      if (!actor || actor.id !== userId || !["student", "tpo"].includes(actor.role ?? "")) throw new ScoutError("SCOUT_FORBIDDEN", "Scout requires the saved account of a student or placement officer.");
      return { query, actor };
    })
    .addNode("parse_criteria", async ({ query, actor, boundFilters }) => {
      const parsed = scoutFiltersSchema.safeParse(boundFilters ?? parseSimpleAlumniFilters(query) ?? await model.parseIntent(query, { role: actor.role, collegeName: actor.collegeName }));
      if (!parsed.success) throw new ScoutError("SCOUT_INVALID_INTENT", "The agent did not return valid search criteria.");
      const filters = parsed.data;
      if (!boundFilters) bindAlumniScope(filters, query, actor.collegeName);
      else if (filters.use_my_college) {
        filters.use_my_college = true; filters.is_alumni = true; filters.college_name = canonicalAlumniCollege(actor.collegeName);
      }
      if (/^find (?:senior|vp\+) alumni from my college[.!?]?$/i.test(normalizeAlumniWording(query).trim())) filters.seniority_level = "vp_plus";
      if (filters.college_name && filters.is_alumni === null) filters.is_alumni = true;
      // In a people-only request, "in Mumbai" describes the alumnus. Their
      // employer can be headquartered elsewhere. Explicit/bound employer
      // criteria still apply to company and combined searches.
      if (!boundFilters && filters.is_alumni
        && /\balumni\b(?:\s+from\s+(?:my|our)\s+college)?(?:\s+are)?\s+(?:(?:working|based|living|located)\s+)?in\b/i.test(normalizeAlumniWording(query))
        && !/\b(?:at|for|compan(?:y|ies)|employers?|startups?|business(?:es)?|headquarter(?:ed|s)?|hq|firms?|organi[sz]ations?|corporations?|enterprises?)\b/i.test(query)) {
        filters.person_location ??= filters.company_location;
        filters.company_location = null;
      }
      // "Alumni at startups" is an employer filter even when the model leaves it out.
      if (!boundFilters && filters.is_alumni && !filters.company_name && !filters.industry && /\bstart-?ups?\b/i.test(query)) filters.industry = "Startup";
      return { filters };
    })
    .addNode("query_internal", async ({ filters }) => ({ internal: await invoke("query_central_datalake", { sql_filters: filters }, () => queryLake(filters)) }))
    .addNode("respond_internal", ({ filters, internal }) => ({ result: { filters, cards: internal, used_external_search: false, discovery_limited: false, ...matchCounts(internal, internal) } }))
    .addNode("discover_companies", async (state) => ({ result: await discoverCompanies({ query: state.query, filters: state.filters, internal: state.internal, model,
      search: (query) => invoke("search_external_companies_and_jobs", { query, filters: state.filters }, () => search({ ...state, maxExternalCalls: 6 }, query, 10)),
      save: (batch) => invoke("upsert_to_datalake", batch, async () => { try { await store.upsertDiscoveries(state.userId, state.query, batch); } catch { throw new ScoutError("SCOUT_WRITE_FAILED", "Discovered companies could not be saved. No unsaved results were returned."); } }),
      read: (filters, options) => invoke("query_central_datalake", { sql_filters: filters, ...(options?.companyDomains ? { company_domains: options.companyDomains } : {}), ...(options?.companyEvidenceTerms ? { company_evidence_terms: options.companyEvidenceTerms } : {}) }, () => queryLake(filters, options)),
    }) }))
    .addNode("discover_alumni", async (state) => {
      let discovered: Pick<ScoutResult, "used_external_search" | "discovery_limited" | "discovery_notice" | "unverified_leads">;
      let providerFailure: unknown;
      const publicPages: ScoutSource[] = [];
      try { discovered = await discoverAlumni({ filters: state.filters, query: state.query, internal: state.internal, model, canPaginate: discovery.supportsPagination !== false,
        search: async (query, limit, page) => { const pages = await invoke("search_external_companies_and_jobs", { query, filters: state.filters }, () => search({ ...state, maxExternalCalls: 12 }, query, limit, page)); publicPages.push(...pages); return pages; },
        save: (batch) => invoke("upsert_to_datalake", batch, async () => { try { await store.upsertDiscoveries(state.userId, state.query, batch); } catch { throw new ScoutError("SCOUT_WRITE_FAILED", "Discovered records could not be saved. No unsaved search result was returned."); } }),
      }); } catch (error) {
        if (canShowSourceLeads(error)) {
          discovered = { used_external_search: true, discovery_limited: true, unverified_leads: unverifiedSourceLeads(publicPages) };
        } else {
        if (!(error instanceof ScoutError) || !["SCOUT_MODEL_UNAVAILABLE", "SCOUT_DISCOVERY_FAILED"].includes(error.code)) throw error;
        providerFailure = error;
        discovered = { used_external_search: true, discovery_limited: true, discovery_notice: "Some external checks could not finish. Showing verified saved matches; retry later to discover more." };
        }
      }
      const cards = await queryLake(state.filters);
      // Unverified results are only worth showing when they could be the alumni asked for.
      if (discovered.unverified_leads) {
        const fitting = discovered.unverified_leads.filter((lead) => alumniLeadFits(lead, state.filters));
        const rest = { ...discovered };
        delete rest.unverified_leads;
        discovered = fitting.length ? { ...rest, unverified_leads: fitting } : rest;
      }
      if (!cards.length && !discovered.unverified_leads?.length && providerFailure) throw providerFailure;
      return { result: { filters: state.filters, cards, ...discovered, ...matchCounts(cards, state.internal) } };
    })
    .addNode("search_external", async (state) => {
      const peopleFirst = state.filters.is_alumni && state.filters.college_name && model.extractAlumniCandidates;
      // A request naming a company and asking for people also searches that company's LinkedIn profiles.
      const sources = await invoke("search_external_companies_and_jobs", { query: state.query, filters: state.filters }, () => search(state, peopleFirst ? alumniSearchQuery(state.filters) : (!state.boundFilters && companyFirstQuery(state.filters)) || state.query));
      return { sources, firstSources: sources, publicSources: sources, externalCalls: state.externalCalls + 1 };
    })
    .addNode("identify_alumni", async (state) => {
      const criteria = `${state.query}\nTrusted search criteria: ${JSON.stringify(state.filters)}`;
      let verified: AlumniCandidate[];
      try { verified = validateAlumniCandidates(await model.extractAlumniCandidates!(criteria, state.sources), state.sources, state.filters); }
      catch (error) { if (!canShowSourceLeads(error)) throw error; return { firstSources: state.sources, alumniCandidates: [], alumniIndex: 0, alumniLimited: true, unverifiedLeads: unverifiedSourceLeads(state.sources), stopReview: !isUnverifiedEvidence(error) }; }
      const candidates = verified.filter((candidate) => !state.internal.some((card) => card.action?.url === candidate.linkedin_url && card.contact_provenance?.length));
      const remaining = Math.max(0, state.maxExternalCalls - state.externalCalls);
      return { firstSources: state.sources, alumniCandidates: candidates.slice(0, remaining), alumniIndex: 0, alumniLimited: candidates.length > remaining, ...(!verified.length ? { unverifiedLeads: unverifiedSourceLeads(state.sources) } : {}) };
    })
    .addNode("search_more_alumni", async (state) => {
      const query = alumniSearchQuery(state.filters, true);
      const sources = await invoke("search_external_companies_and_jobs", { query, filters: state.filters }, () => search(state, query));
      return { sources, publicSources: sources, externalCalls: state.externalCalls + 1, alumniFallbackUsed: true };
    })
    .addNode("resolve_alumni_employer", async (state) => {
      const query = alumniEmployerQuery(state.alumniCandidates[state.alumniIndex]);
      const sources = await invoke("search_external_companies_and_jobs", { query, filters: state.filters }, () => search(state, query));
      return { sources, publicSources: sources, externalCalls: state.externalCalls + 1 };
    })
    .addNode("advance_alumni", ({ alumniIndex }) => ({ alumniIndex: alumniIndex + 1 }))
    .addNode("validate_discovery", async ({ query, sources }) => reviewPublicDiscovery(() => model.extractDiscoveries(query, sources), sources))
    .addNode("write_discovery", writeBatch)
    .addNode("prepare_enrichment", ({ discovered: saved, internal, maxExternalCalls, stopReview }) => {
      const discovered = new Map(saved);
      for (const card of internal) if (card.company_domain) discovered.set(canonicalCompanyDomain(card.company_domain), card.company_name);
      return { discovered, enrichmentTargets: stopReview ? [] : [...discovered.entries()].slice(0, Math.max(0, maxExternalCalls - 1)), enrichmentIndex: 0 };
    })
    .addNode("enrich_contacts", async (state) => {
      // Companies are checked a few at a time: each check is one people search plus one model
      // review, and the review is the slow part. Saves stay one at a time so record limits hold.
      const filters = state.filters;
      const targets = state.enrichmentTargets.slice(0, Math.max(0, state.maxExternalCalls - state.externalCalls));
      let saved = { savedCompanies: state.savedCompanies, savedContacts: state.savedContacts, discovered: state.discovered };
      let writes: Promise<unknown> = Promise.resolve();
      let stop = false, next = 0, lastSources: ScoutSource[] = [];
      const publicSources: ScoutSource[] = [], leads: UnverifiedScoutLead[][] = [];
      async function check(index: number) {
        const [domain, name] = targets[index];
        const args = { company_domain: domain, role_filter: filters.seniority_level, college_filter: filters.college_name };
        const sources = await invoke("enrich_person_contact", args, () => search({ ...state, externalCalls: state.externalCalls + index }, linkedinPeopleQuery(name, filters)));
        publicSources.push(...sources);
        if (!sources.length || stop) return;
        lastSources = sources;
        const merged = new Map<string, ScoutSource>();
        // This step's people results come first so the evidence limit below never drops them.
        for (const source of [...sources, ...state.firstSources]) {
          const previous = merged.get(source.url);
          merged.set(source.url, previous ? { ...source, content: `${previous.content}\n${source.content}`.slice(0, 25_000) } : source);
        }
        const evidence = [...merged.values()].slice(0, 10);
        const review = await reviewPublicDiscovery(() => model.extractDiscoveries(state.query, evidence), evidence);
        if (review.unverifiedLeads?.length) leads.push(review.unverifiedLeads);
        if (review.stopReview) stop = true;
        const write = writes.then(async () => { saved = { ...saved, ...(await writeBatch({ ...state, ...saved, batch: review.batch })) }; });
        writes = write.catch(() => undefined);
        await write;
      }
      async function worker() { while (!stop && next < targets.length) await check(next++); }
      await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
      await writes;
      return { ...saved, sources: lastSources, publicSources, externalCalls: state.externalCalls + next, enrichmentIndex: next,
        unverifiedLeads: leads.reduce((all, item) => mergeUnverifiedLeads(all, item), [] as UnverifiedScoutLead[]), ...(stop ? { stopReview: true } : {}) };
    })
    .addNode("validate_enrichment", async ({ query, firstSources, sources, alumniCandidates, alumniIndex }) => {
      const merged = new Map<string, ScoutSource>();
      // This step's people results come first so the evidence limit below never drops them.
      for (const source of [...sources, ...firstSources]) {
        const previous = merged.get(source.url);
        merged.set(source.url, previous ? { ...source, content: `${previous.content}\n${source.content}`.slice(0, 25_000) } : source);
      }
      const evidence = [...merged.values()].slice(0, 10);
      if (!alumniCandidates.length) return reviewPublicDiscovery(() => model.extractDiscoveries(query, evidence), evidence);
      const person = alumniCandidates[alumniIndex];
      // Resolve only employer facts from this step's documents. Re-extracting the
      // already verified person would lose education or cite a profile for a guessed domain.
      const possibleEmail = sources.some((source) => source.content.toLowerCase().includes(person.full_name.toLowerCase()) && /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(source.content));
      const focus = `Resolve the official website domain for employer "${person.company_name}". Preserve the exact published employer name. Extract only supported employer companies; unknown metadata must be null. ${possibleEmail ? `Include a contact only if these documents explicitly publish a work email and LinkedIn profile for ${person.full_name}.` : "Contacts must be empty."}`;
      const employerReview = await reviewPublicDiscovery(() => model.extractDiscoveries(focus, sources), sources), employerBatch = employerReview.batch;
      const employer = employerBatch.companies.find((company) => company.name.trim().toLowerCase() === person.company_name.trim().toLowerCase());
      if (!employer) return employerReview;
      const published = employerBatch.contacts.find((contact) => contact.linkedin_url === person.linkedin_url && contact.company_domain === employer.domain);
      const contact = {
        company_domain: employer.domain, full_name: person.full_name, job_title: person.job_title, seniority_level: person.seniority_level,
        email: published?.email ?? null, linkedin_url: person.linkedin_url, location: person.location, is_alumni: true,
        alumni_college_name: person.college_name, alumni_graduation_year: null,
        evidence: [...person.evidence, ...(published?.evidence ?? [])].slice(0, 6),
      };
      const reviewed = reviewDiscovery({ companies: employerBatch.companies, contacts: [...employerBatch.contacts.filter((item) => item.linkedin_url !== person.linkedin_url), contact] }, evidence);
      return { ...reviewed, unverifiedLeads: mergeUnverifiedLeads(employerReview.unverifiedLeads, reviewed.unverifiedLeads) };
    })
    .addNode("write_enrichment", writeBatch)
    .addNode("final_read", async ({ filters }) => ({ cards: await queryLake(filters) }))
    .addNode("respond_external", ({ filters, cards, internal, discovered, enrichmentTargets, alumniLimited, unverifiedLeads, publicSources, stopReview }) => {
      const covered = new Set(cards.flatMap((card) => [...(card.company_provenance ?? []), ...(card.contact_provenance ?? [])].map((proof) => proof.source_url)));
      const leads = mergeUnverifiedLeads(unverifiedLeads, unverifiedSourceLeads(publicSources.filter((source) => !covered.has(source.url))))
        .filter((lead) => !filters.is_alumni || alumniLeadFits(lead, filters));
      return { result: { filters, cards, used_external_search: true, discovery_limited: !!leads.length || (filters.is_alumni && model.extractAlumniCandidates ? alumniLimited : discovered.size > enrichmentTargets.length), ...(leads.length ? { unverified_leads: leads } : {}), ...(stopReview ? { review_incomplete: true } : {}), ...matchCounts(cards, internal) } };
    })
    .addEdge(START, "validate_actor")
    .addEdge("validate_actor", "parse_criteria")
    .addEdge("parse_criteria", "query_internal")
    .addConditionalEdges("query_internal", ({ query, filters, internal, requireContact, boundFilters }) => !boundFilters && filters.is_alumni && filters.college_name && model.extractAlumniCandidates ? "discover_alumni" : !boundFilters && !filters.is_alumni && /\b(?:startups?|companies|employers?)\b/i.test(query) && !/\b(?:contacts?|email|linkedin|recruiters?|founders?)\b|who\s+(?:do|can|should)\s+I/i.test(query) && model.extractCompanyCandidates && model.extractCompanyDetails ? "discover_companies" : !filters.is_alumni && (requireContact ? internal.filter((card) => card.contact_id && card.action && card.contact_provenance?.length).length : internal.length) >= 5 ? "respond_internal" : "search_external")
    .addEdge("discover_companies", END)
    .addEdge("discover_alumni", END)
    .addEdge("respond_internal", END)
    .addConditionalEdges("search_external", ({ sources, filters, externalCalls, maxExternalCalls }) => filters.is_alumni && filters.college_name && model.extractAlumniCandidates ? sources.length ? "identify_alumni" : externalCalls + 1 < maxExternalCalls ? "search_more_alumni" : "final_read" : sources.length ? "validate_discovery" : "prepare_enrichment")
    .addConditionalEdges("identify_alumni", ({ alumniCandidates, alumniFallbackUsed, externalCalls, maxExternalCalls, stopReview }) => stopReview ? "final_read" : alumniCandidates.length ? "resolve_alumni_employer" : !alumniFallbackUsed && externalCalls + 1 < maxExternalCalls ? "search_more_alumni" : "final_read")
    .addConditionalEdges("search_more_alumni", ({ sources }) => sources.length ? "identify_alumni" : "final_read")
    .addConditionalEdges("resolve_alumni_employer", ({ sources }) => sources.length ? "validate_enrichment" : "advance_alumni")
    .addConditionalEdges("advance_alumni", ({ alumniIndex, alumniCandidates }) => alumniIndex < alumniCandidates.length ? "resolve_alumni_employer" : "final_read")
    .addEdge("validate_discovery", "write_discovery")
    .addEdge("write_discovery", "prepare_enrichment")
    .addConditionalEdges("prepare_enrichment", ({ enrichmentTargets }) => enrichmentTargets.length ? "enrich_contacts" : "final_read")
    .addEdge("enrich_contacts", "final_read")
    .addEdge("validate_enrichment", "write_enrichment")
    .addConditionalEdges("write_enrichment", ({ filters, stopReview }) => stopReview ? "final_read" : filters.is_alumni && filters.college_name && model.extractAlumniCandidates ? "advance_alumni" : "final_read")
    .addEdge("final_read", "respond_external")
    .addEdge("respond_external", END)
    .compile();

  async function run(userId: string, value: unknown, boundFilters?: ScoutFilters, options: { maxExternalCalls?: number; requireContact?: boolean } = {}): Promise<ScoutResult> {
    // No checkpoint or shared conversation: every invocation starts with fresh bounded discovery state.
    const state = await graph.invoke({ userId, value, boundFilters, maxExternalCalls: z.number().int().min(1).max(4).parse(options.maxExternalCalls ?? 4), requireContact: options.requireContact ?? false, externalCalls: 0, savedCompanies: 0, savedContacts: 0, discovered: new Map(), enrichmentTargets: [], enrichmentIndex: 0, alumniCandidates: [], alumniIndex: 0, alumniLimited: false, alumniFallbackUsed: false }, { recursionLimit: 32 });
    return state.result;
  }
  return { run: (userId: string, value: unknown) => run(userId, value), runBound: (userId: string, value: unknown, filters: ScoutFilters, options?: { maxExternalCalls?: number; requireContact?: boolean }) => run(userId, value, scoutFiltersSchema.parse(filters), options) };
}
