import { canonicalAlumniCollege } from "./college";
import { createHash } from "node:crypto";
import { alumniCandidateBatchSchema, alumniEmployerQuery, alumniSearchQuery, sectorSearchTerm, validateAlumniCandidates, type AlumniCandidate } from "./alumni";
import { canonicalLinkedinUrl, publicSourceUrl } from "./evidence";
import { ScoutError } from "./errors";
import { sourceDocumentSchema, type ScoutCard, type ScoutDiscoveryBatch, type ScoutFilters, type ScoutSource } from "./schemas";
import type { ScoutModel } from "./service";
import { parsePublishedAlumni, professionalHeadline, publishedEmployment, publishedLocation } from "./profile-fields";
import { matchesLocation } from "./filter-matching";
import { isUnverifiedEvidence, mergeUnverifiedLeads, reviewDiscovery, unverifiedSourceLeads, type UnverifiedScoutLead } from "./unverified";

const MAX_SEARCHES = 12, TARGET = 6, MAX_PROFILE_CHECKS = 2;
const clean = (s: string) => s.replace(/["\r\n]/g, " ").trim();
const profileUrl = (url: string) => { try { return canonicalLinkedinUrl(url); } catch { return null; } };
function mergeSources(sources: ScoutSource[]) {
  const result = new Map<string, ScoutSource>();
  for (const source of sources) {
    const url = profileUrl(source.url) ?? publicSourceUrl(source.url);
    const old = result.get(url);
    result.set(url, { ...source, url, content: old && old.content !== source.content ? `${old.content}\n${source.content}`.slice(0, 25_000) : source.content });
  }
  return [...result.values()];
}
function retrievalQueries(filters: ScoutFilters) {
  // A city search must also reach public college/company directories when
  // profile-site indexing is empty or unavailable. Eligibility stays exact.
  return filters.seniority_level ? [alumniSearchQuery(filters), alumniSearchQuery(filters, true)]
    : [alumniSearchQuery(filters), alumniSearchQuery(filters, true),
      `"${clean(canonicalAlumniCollege(filters.college_name!))}" ${filters.company_name ? `"${clean(filters.company_name)}" ` : filters.industry ? `${sectorSearchTerm(filters.industry)} ` : ""}${clean(filters.person_location ?? "")} alumni LinkedIn`];
}
function knownProfile(card: ScoutCard, url: string) {
  return profileUrl(card.action?.url ?? "") === url || card.contact_provenance?.some((proof) => profileUrl(proof.source_url) === url);
}

/** Broader retrieval and profile follow-ups; no provisional person is ever returned or saved. */
export async function discoverAlumni({ filters, query, internal, model, search, save, canPaginate }: {
  filters: ScoutFilters; query: string; internal: ScoutCard[]; model: ScoutModel;
  search(query: string, limit: 5 | 10, page?: 1 | 2): Promise<ScoutSource[]>;
  save(batch: ScoutDiscoveryBatch): Promise<void>;
  canPaginate: boolean;
}) {
  let calls = 0, savedCompanies = 0, savedContacts = 0, limited = false;
  const candidates = new Map<string, AlumniCandidate>();
  const analyzed = new Set<string>();
  let pool: ScoutSource[] = [];
  let unverified: UnverifiedScoutLead[] = [];
  async function lookup(text: string, limit: 5 | 10, page: 1 | 2 = 1) {
    if (++calls > MAX_SEARCHES) throw new ScoutError("SCOUT_LIMIT_EXCEEDED", "Alumni discovery reached its search budget.");
    const sources = await search(text, limit, page);
    if (sources.length > limit) throw new ScoutError("SCOUT_LIMIT_EXCEEDED", "Alumni discovery returned too many sources.");
    return sources.map((source) => sourceDocumentSchema.parse(source));
  }
  async function shortlist(sources: ScoutSource[]) {
    if (!sources.length) return;
    const normalized = mergeSources(sources);
    // Skip only an identical complete batch. A changed group retains earlier
    // documents that may prove employment alongside newly found education.
    const fingerprint = createHash("sha256").update(JSON.stringify([...normalized].sort((a, b) => a.url.localeCompare(b.url)))).digest("hex");
    const fresh = analyzed.has(fingerprint) ? [] : normalized;
    const criteria = `${query}\nTrusted search criteria: ${JSON.stringify(filters)}`;
    const parsed = parsePublishedAlumni(fresh, filters);
    const remaining = fresh.filter((source) => !parsed.some((person) => person.linkedin_url === source.url)
      && (!profileUrl(source.url) || professionalHeadline(source)) && /\b(?:education|studied|alumn(?:us|a|i)|graduat(?:e|ed|ion)|class of)\b/i.test(source.content));
    let interpreted: AlumniCandidate[] = [];
    let rejectedCandidates = false;
    try { if (remaining.length) {
      const raw = await model.extractAlumniCandidates!(criteria, remaining);
      interpreted = validateAlumniCandidates(raw, remaining, filters);
      const candidates = alumniCandidateBatchSchema.safeParse(raw);
      rejectedCandidates = !candidates.success || candidates.data.candidates.length > interpreted.length;
    } }
    catch (error) { if (!isUnverifiedEvidence(error)) throw error; }
    const verified = [...parsed, ...interpreted];
    const covered = new Set(verified.flatMap((person) => person.evidence.map((proof) => publicSourceUrl(proof.source_url))));
    unverified = mergeUnverifiedLeads(unverified, unverifiedSourceLeads([...fresh.filter((source) => !covered.has(publicSourceUrl(source.url))), ...(rejectedCandidates ? remaining : [])]));
    analyzed.add(fingerprint);
    for (const candidate of verified) {
      const unchanged = internal.some((card) => knownProfile(card, candidate.linkedin_url) && card.contact_name === candidate.full_name && card.title === candidate.job_title && card.company_name === candidate.company_name && card.person_location === candidate.location);
      if (!unchanged && candidates.size < TARGET) candidates.set(candidate.linkedin_url, candidate);
    }
    pool = mergeSources([...pool, ...normalized]);
  }
  for (const text of retrievalQueries(filters)) {
    await shortlist(await lookup(text, 10));
    if (candidates.size + internal.length >= TARGET) break;
  }
  if (canPaginate && !filters.seniority_level && candidates.size + internal.length < TARGET) {
    await shortlist(await lookup(retrievalQueries(filters)[1], 10, 2));
  }
  // A search hit may expose college/employer but omit the education label or job
  // title. Search that exact public profile again instead of guessing the fact.
  const visited = new Set<string>();
  for (let check = 0; check < MAX_PROFILE_CHECKS && candidates.size + internal.length < TARGET; check++) {
    const lead = [...pool].sort((a, b) => Number(publishedEmployment(b)?.seniority_level === "vp") - Number(publishedEmployment(a)?.seniority_level === "vp")).find((source) => {
      const url = profileUrl(source.url);
      const location = publishedLocation(source);
      return url && !visited.has(url) && !candidates.has(url) && !internal.some((card) => knownProfile(card, url))
        && professionalHeadline(source)
        && (!location || !filters.person_location || matchesLocation(location, filters.person_location))
        && !/\b(?:student|aspiring|undergraduate|professor|committee|association)\b/i.test(source.title)
        && source.content.toLowerCase().includes(canonicalAlumniCollege(filters.college_name!).toLowerCase());
    });
    if (!lead) break;
    // Reserve one employer lookup for every accepted candidate plus this lead.
    const employers = new Set([...candidates.values()].map((person) => person.company_name.trim().toLowerCase()));
    if (calls + employers.size + 2 > MAX_SEARCHES) { limited = true; break; }
    const url = profileUrl(lead.url)!;
    visited.add(url);
    const sources = await lookup(`site:${url.replace("https://www.", "")} Education ${clean(filters.person_location ?? "")}`, 5);
    const sameProfile = sources.filter((source) => profileUrl(source.url) === url);
    if (sameProfile.length) await shortlist(mergeSources([lead, ...sameProfile]));
  }
  const people = [...candidates.values()];
  limited ||= candidates.size >= TARGET || visited.size >= MAX_PROFILE_CHECKS;
  // These maps exist only for this invocation. Each person still receives their
  // own validated contact, published-email check, write-back and final lake read.
  const employerSources = new Map<string, ScoutSource[]>();
  const employerBatches = new Map<string, ScoutDiscoveryBatch>();
  for (const person of people) {
    const key = person.company_name.trim().toLowerCase();
    const personSources = pool.filter((source) => person.evidence.some((proof) => publicSourceUrl(proof.source_url) === source.url));
    if (!employerSources.has(key) && calls >= MAX_SEARCHES) { limited = true; unverified = mergeUnverifiedLeads(unverified, unverifiedSourceLeads(personSources)); continue; }
    const sources = employerSources.get(key) ?? await lookup(alumniEmployerQuery(person), 5);
    employerSources.set(key, sources);
    if (!sources.length) { unverified = mergeUnverifiedLeads(unverified, unverifiedSourceLeads(personSources)); continue; }
    const emailPublished = sources.some((source) => source.content.toLowerCase().includes(person.full_name.toLowerCase()) && /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(source.content));
    const focus = `Resolve the official website domain for employer "${person.company_name}". Preserve this employer name exactly. Extract supported companies only; unknown metadata is null. ${emailPublished ? `Include a contact only if these documents explicitly publish a work email and LinkedIn profile for ${person.full_name}.` : "Contacts must be empty."}`;
    const review = employerBatches.has(focus) ? null : reviewDiscovery(await model.extractDiscoveries(focus, sources), sources);
    if (review) unverified = mergeUnverifiedLeads(unverified, review.unverifiedLeads);
    const employerBatch = employerBatches.get(focus) ?? review!.batch;
    employerBatches.set(focus, employerBatch);
    const company = employerBatch.companies.find((item) => item.name.trim().toLowerCase() === person.company_name.trim().toLowerCase());
    let batch = employerBatch;
    if (company) {
      const published = employerBatch.contacts.find((contact) => contact.linkedin_url === person.linkedin_url && contact.company_domain === company.domain);
      const reviewed = reviewDiscovery({ companies: employerBatch.companies, contacts: [...employerBatch.contacts.filter((item) => item.linkedin_url !== person.linkedin_url), {
        company_domain: company.domain, full_name: person.full_name, job_title: person.job_title, seniority_level: person.seniority_level,
        email: published?.email ?? null, linkedin_url: person.linkedin_url, location: person.location, is_alumni: true,
        alumni_college_name: person.college_name, alumni_graduation_year: null, evidence: [...person.evidence, ...(published?.evidence ?? [])].slice(0, 6),
      }] }, mergeSources([...personSources, ...sources]));
      batch = reviewed.batch;
      unverified = mergeUnverifiedLeads(unverified, reviewed.unverifiedLeads);
    } else {
      unverified = mergeUnverifiedLeads(unverified, unverifiedSourceLeads(personSources));
    }
    savedCompanies += batch.companies.length; savedContacts += batch.contacts.length;
    if (savedCompanies > 20 || savedContacts > 40) throw new ScoutError("SCOUT_LIMIT_EXCEEDED", "Alumni discovery exceeded its record limit.");
    if (batch.companies.length || batch.contacts.length) await save(batch);
  }
  return { used_external_search: calls > 0, discovery_limited: limited || !!unverified.length, ...(unverified.length ? { unverified_leads: unverified } : {}) };
}
