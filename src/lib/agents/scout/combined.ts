import { foundContacts, type ScoutProgress } from "./found";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { JobsError, type JobsResponse, type JobSearch, type PublicJob } from "../../jobs/types";
import { combinedScoutIntentSchema, type CombinedScoutIntent, type CombinedScoutJob, type CombinedScoutResult, type NamedHiringContact, type UncertainScoutResult } from "./combined-schemas";
import { ScoutError } from "./errors";
import { scoutQuerySchema, type ScoutCard, type ScoutFilters } from "./schemas";
import { createScoutService, type ScoutActor, type ScoutDiscovery, type ScoutModel, type ScoutStore } from "./service";
import { bindAlumniScope, hasAlumniRequest, sameAlumniCollege } from "./college";
import { headcountWithin, supportsHeadcountEvidence } from "./headcount";
import { matchesCompanyName, matchesLocation } from "./filter-matching";
import { alumniNounPattern } from "./alumni-language";
import { canShowSourceLeads, isUnverifiedEvidence, mergeUnverifiedLeads, unverifiedSourceLeads, type UnverifiedScoutLead } from "./unverified";
import { promisingLeads, resolveLeadContacts } from "./lead-contacts";
import { assessJob } from "../../preferences/evaluate";
import { hasPreferences, type CareerPreferences } from "../../preferences/schema";

export type CombinedScoutModel = ScoutModel & {
  parseCombinedIntent(query: string, actor: Pick<ScoutActor, "role" | "collegeName">): Promise<unknown>;
};
type CombinedStore = ScoutStore & { queryJobs(search: JobSearch): Promise<PublicJob[]> };
/** The student's own saved preferences and skills, used to search for roles that fit them. */
export type StudentContext = { preferences: CareerPreferences | null; skills: string[] };
type Dependencies = { store: CombinedStore; model: CombinedScoutModel; discovery: ScoutDiscovery; jobs: { refresh(userId: string, search: JobSearch): Promise<JobsResponse> }; onProgress?: ScoutProgress; context?: StudentContext };
/**
 * The role words in a job query, without company or place filler. "startup jobs in
 * Mumbai" or "hybrid roles" name no role, so they become null and the student's own
 * target is used instead (a filler word would otherwise have to appear in every listing).
 */
export function roleQuery(value: string | null): string | null {
  if (!value) return null;
  const filler = /\b(?:startups?|companies|company|firms?|hybrid|remote|on-?site|wfh|work|from|home|office|people|employees|small|early[- ]stage|all|jobs?|roles?|openings?|positions?|vacanc(?:y|ies)|in|at|with|and|or|the|a|an|mumbai|bombay|bengaluru|bangalore|delhi|ncr|pune|hyderabad|chennai|kolkata|noida|gurugram|gurgaon|ahmedabad|india|\d+(?:\s*[-–—]\s*\d+)?)\b/gi;
  const words = value.replace(filler, " ").replace(/[^\p{L}\p{N}+#. -]/gu, " ").replace(/\s+/g, " ").trim();
  return words.length >= 2 ? words : null;
}
/** "All jobs at startups" names no role: search for what this student is aiming for. */
export function targetJobQuery(plan: Pick<CombinedScoutIntent, "job_query" | "startup_only">, context?: StudentContext) {
  if (plan.job_query) return plan.job_query;
  const role = context?.preferences?.roles[0] ?? (context?.skills[0] ? `${context.skills[0]} developer` : null);
  return role ?? (plan.startup_only ? "startup" : "jobs");
}
const plain = (value: string | null | undefined) => value?.trim().toLowerCase() ?? "";
const same = (left: string | null | undefined, right: string | null | undefined) => plain(left) === plain(right);
const words = (text: string | null | undefined, term: string) => new RegExp(`(?:^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^a-z0-9])`, "i").test(text ?? "");
const dedupe = (cards: ScoutCard[]) => [...new Map(cards.map((card) => [`${card.company_id}:${card.contact_id ?? "company"}`, card])).values()];

/** Reapply explicit facts so an intent model cannot silently replace 10–20 by 11–50. */
function bindIntent(value: unknown, query: string, actor: ScoutActor): CombinedScoutIntent {
  const parsed = combinedScoutIntentSchema.safeParse(value);
  if (!parsed.success) throw new ScoutError("SCOUT_INVALID_INTENT", "Scout could not preserve the requested job, company and contact criteria.");
  const plan = parsed.data;
  plan.company_filters.company_name ??= plan.company_name;
  plan.job_query = roleQuery(plan.job_query);
  const primary = query.split(new RegExp("\\b(?:or|alternatively)\\s+(?:(?:check|find|show|search|list)\\s+)?(?:which\\s+of\\s+)?(?:(?:my|our)\\s+(?:college\\s+)?)?(?:(?:senior|vp\\+)\\s+)?" + alumniNounPattern + "\\b", "i"))[0];
  const statedCity = (text: string) => text.match(/\bin\s+(Mumbai|Bengaluru|Bangalore|Delhi|Pune|Chennai|Hyderabad|Kolkata|Noida|Gurugram|Gurgaon|Ahmedabad)\b/i)?.[1];
  const companyCity = statedCity(primary);
  // Alumni city belongs to the person; retain the model's separate employer
  // location rather than replacing it with the first city in the clause.
  if (companyCity && !hasAlumniRequest(primary)) plan.company_filters.company_location = companyCity;
  const range = primary.match(/\b([1-9]\d{0,5})\s*[-–—]\s*([1-9]\d{0,5})\b/);
  if (range) plan.company_filters.headcount_range = `${range[1]}-${range[2]}`;
  const policy = primary.match(/\b(hybrid|remote|onsite|on-site)\b/i)?.[1]?.toLowerCase();
  if (policy) plan.company_filters.work_policy = policy === "on-site" ? "onsite" : policy as "hybrid" | "remote" | "onsite";
  if (/\bstartups?\b/i.test(primary)) plan.startup_only = true;
  if (/\b(?:contacts?|email|linkedin|recruiters?|founders?)\b/i.test(primary)) plan.contact_required = true;
  // An "or my alumni" alternative is independent from the employers' size/policy.
  const separateAlumni = primary.length < query.length;
  if (separateAlumni) {
    plan.company_filters.is_alumni = null; plan.company_filters.college_name = null;
    plan.company_filters.use_my_college = false; plan.company_filters.seniority_level = null;
    if (!plan.alumni_filters) throw new ScoutError("SCOUT_INVALID_INTENT", "Scout did not retain the requested alumni alternative. Retry the request.");
    const alternative = query.slice(primary.length);
    const alumniCity = statedCity(alternative);
    if (alumniCity) plan.alumni_filters.person_location = alumniCity;
    plan.alumni_filters.company_location = null; plan.alumni_filters.headcount_range = null;
    plan.alumni_filters.work_policy = null; plan.alumni_filters.industry = null;
  }
  bindAlumniScope(plan.company_filters, primary, actor.collegeName);
  if (!hasAlumniRequest(query)) plan.alumni_filters = null;
  else if (plan.alumni_filters) bindAlumniScope(plan.alumni_filters, separateAlumni ? query.slice(primary.length) : query, actor.collegeName);
  if (plan.alumni_filters && /\bvp\s*(?:\+|plus|(?:level\s+)?and\s+above)/i.test(query)) plan.alumni_filters.seniority_level = "vp_plus";
  return plan;
}

function companyAssessment(card: ScoutCard, plan: CombinedScoutIntent): { excluded: boolean; unknown: string[] } {
  const filter = plan.company_filters, unknown: string[] = [];
  if (plan.company_name && !words(card.company_name, plan.company_name)) return { excluded: true, unknown };
  for (const [value, target, name] of [[card.company_location, filter.company_location, "company location"], [card.work_policy === "unknown" ? null : card.work_policy, filter.work_policy, "company work policy"]]) {
    if (!target) continue;
    if (!value) unknown.push(`The ${name} is unknown.`);
    else if (!same(value, target)) return { excluded: true, unknown };
  }
  if (filter.headcount_range && !headcountWithin(card.headcount_range, filter.headcount_range)) unknown.push(card.headcount_range ? `Published size ${card.headcount_range} does not prove the requested ${filter.headcount_range} headcount.` : `No published headcount proves the requested ${filter.headcount_range} size.`);
  if (filter.industry && !card.industry_tags?.some((tag) => same(tag, filter.industry))) unknown.push(`The requested ${filter.industry} industry is not evidenced.`);
  if (plan.startup_only && !card.industry_tags?.some((tag) => /^startups?$/i.test(tag))) unknown.push("Startup status has no published evidence.");
  const evidence = card.company_provenance?.map((entry) => entry.quote).join("\n") ?? "";
  if (!evidence) unknown.push("Company criteria have no saved public evidence.");
  else {
    if (filter.headcount_range && !supportsHeadcountEvidence(evidence, card.headcount_range)) unknown.push(`Saved evidence does not confirm the published headcount for ${filter.headcount_range}.`);
    for (const requested of [filter.company_location, filter.work_policy, filter.industry, ...(plan.startup_only ? ["startup"] : [])].filter((value): value is string => !!value)) {
      const supported = requested === "startup" ? /\bstartups?\b/i.test(evidence) : words(evidence.replace(/(\d)\s*[-–—]\s*(?=\d)/g, "$1-"), requested);
      if (!supported) unknown.push(`Saved evidence does not confirm ${requested}.`);
    }
  }
  return { excluded: false, unknown: [...new Set(unknown)] };
}
function validContact(card: ScoutCard, filters: ScoutFilters): boolean {
  if (!card.contact_id || !card.action || !card.contact_provenance?.length) return false;
  return (!filters.is_alumni || (card.is_alumni === true && (!filters.college_name || sameAlumniCollege(card.alumni_college_name ?? "", filters.college_name))))
    && (!filters.company_name || matchesCompanyName(card.company_name, filters.company_name))
    && (!filters.person_location || matchesLocation(card.person_location, filters.person_location))
    && (!filters.seniority_level || (filters.seniority_level === "vp_plus" ? ["vp", "cxo"].includes(card.seniority_level ?? "") : card.seniority_level === filters.seniority_level));
}
function classify(plan: CombinedScoutIntent, cards: ScoutCard[], jobs: PublicJob[]) {
  const exactJobs: CombinedScoutJob[] = [], contacts: ScoutCard[] = [], uncertain: UncertainScoutResult[] = [];
  const validCards = cards.filter((card) => !companyAssessment(card, plan).excluded);
  for (const card of validCards) {
    const assessment = companyAssessment(card, plan);
    if (!assessment.unknown.length && validContact(card, plan.company_filters)) contacts.push(card);
  }
  for (const job of jobs.filter((job) => job.isOpen)) {
    if (plan.company_filters.company_location && job.location && !words(job.location, plan.company_filters.company_location)) continue;
    if (plan.company_filters.work_policy && job.workPolicy && job.workPolicy !== plan.company_filters.work_policy) continue;
    // Search-engine listings create a bare employer record; Scout's sourced record for the
    // same employer has its own id, so link by name as well.
    const matches = validCards.filter((card) => card.company_id === job.companyId || matchesCompanyName(card.company_name, job.companyName));
    const company = matches[0];
    const unknown = company ? companyAssessment(company, plan).unknown : ["This saved job is not linked to a company with verified search criteria."];
    if (plan.company_filters.company_location && !job.location) unknown.push("The job location is not published.");
    if (plan.company_filters.work_policy && !job.workPolicy) unknown.push("The job work policy is not published.");
    const companyContacts = matches.filter((card) => validContact(card, plan.company_filters));
    if (plan.contact_required && !companyContacts.length) unknown.push("A sourced contact with a published work email or LinkedIn profile is still needed.");
    if (unknown.length || !company) uncertain.push({ job, ...(company ? { company } : {}), reasons: [...new Set(unknown)] });
    else exactJobs.push({ job, company, contacts: companyContacts });
  }
  for (const card of validCards) {
    if (jobs.some((job) => job.companyId === card.company_id || matchesCompanyName(card.company_name, job.companyName))) continue;
    const assessment = companyAssessment(card, plan);
    if (assessment.unknown.length) uncertain.push({ company: card, reasons: assessment.unknown });
  }
  const hasContact = (entry: UncertainScoutResult) => !!(entry.company?.contact_id && entry.company.action);
  return { jobs: exactJobs, contacts: dedupe(contacts), uncertain: [...uncertain.filter(hasContact), ...uncertain.filter((entry) => !hasContact(entry))].slice(0, 20) };
}

export function createCombinedScoutService(dependencies: Dependencies) {
  const { store, model } = dependencies;
  return { async run(userId: string, value: unknown): Promise<CombinedScoutResult> {
    z.uuid().parse(userId);
    const query = scoutQuerySchema.parse(value);
    // Search budget and provider failures belong to this invocation, never a shared singleton.
    let searches = 0, limited = false, publicUnavailable = false, modelUnavailable = false, jobDiscoveryAttempted = false;
    const reasons: string[] = [];
    let unverified: UnverifiedScoutLead[] = [];
    const leadDomains: string[] = [];
    let namedContacts: NamedHiringContact[] = [];
    const preferences = hasPreferences(dependencies.context?.preferences) ? dependencies.context!.preferences : null;
    // Only dealbreakers here: the request itself decides city and work style.
    const dealbreaker = (job: PublicJob) => !!preferences && assessJob({ ...job, description: job.description ?? "" }, { ...preferences, locations: [], workPolicies: [] }).setAside.length > 0;
    const publicPages: Parameters<typeof unverifiedSourceLeads>[0] = [];
    const scout = createScoutService({ store, model, onProgress: dependencies.onProgress, discovery: { async search(text) {
      if (publicUnavailable || searches >= 10) { limited = true; return []; }
      searches++;
      try { const pages = await dependencies.discovery.search(text); publicPages.push(...pages); return pages; }
      catch (error) { publicUnavailable = true; throw error; }
    } } });
    const State = Annotation.Root({
      actor: Annotation<ScoutActor>(), plan: Annotation<CombinedScoutIntent>(),
      initialJobs: Annotation<PublicJob[]>(), initialCards: Annotation<ScoutCard[]>(),
      cards: Annotation<ScoutCard[]>(), alumni: Annotation<ScoutCard[]>(), jobs: Annotation<PublicJob[]>(),
      result: Annotation<CombinedScoutResult>(),
    });
    const searchFor = (plan: CombinedScoutIntent): JobSearch => ({ ...(plan.job_query ? { query: plan.job_query } : {}), ...(plan.company_filters.company_location ? { location: plan.company_filters.company_location } : {}) });
    async function readLake(filters: ScoutFilters) {
      try { return await store.queryLake(filters); } catch { throw new ScoutError("SCOUT_LAKE_READ_FAILED", "Scout could not reread the saved company and contact evidence."); }
    }
    async function readJobs(plan: CombinedScoutIntent) {
      try {
        const target = targetJobQuery(plan, dependencies.context);
        const focused = target && !["jobs", "startup"].includes(target) ? await store.queryJobs({ ...searchFor(plan), query: target }) : [];
        if (focused.length >= 5) return focused;
        const wide = await store.queryJobs(searchFor(plan));
        return [...new Map([...focused, ...wide].map((job) => [job.id, job])).values()];
      } catch { throw new ScoutError("SCOUT_LAKE_READ_FAILED", "Scout could not reread saved job listings."); }
    }
    async function discover(filters: ScoutFilters, maxExternalCalls: number, retrievalQuery = query) {
      // Once this invocation's model is unavailable, further enrichment cannot
      // finish. Preserve committed evidence and avoid spending more quota.
      if (modelUnavailable) return;
      try { const result = await scout.runBound(userId, retrievalQuery, filters, { maxExternalCalls, requireContact: true }); limited ||= result.discovery_limited; modelUnavailable ||= !!result.review_incomplete; unverified = mergeUnverifiedLeads(unverified, result.unverified_leads ?? []); }
      catch (error) {
        if (canShowSourceLeads(error)) {
          unverified = mergeUnverifiedLeads(unverified, unverifiedSourceLeads(publicPages));
          if (!isUnverifiedEvidence(error)) modelUnavailable = true;
          reasons.push("Some public leads could not be verified and are shown separately for review.");
          return;
        }
        if (!(error instanceof ScoutError) || !["SCOUT_MISSING_CONFIGURATION", "SCOUT_DISCOVERY_FAILED", "SCOUT_LIMIT_EXCEEDED", "SCOUT_MODEL_UNAVAILABLE"].includes(error.code)) throw error;
        if (error.code === "SCOUT_MODEL_UNAVAILABLE") modelUnavailable = true;
        reasons.push(error.message); limited = true;
      }
    }
    const graph = new StateGraph(State)
      .addNode("validate_actor", async () => {
        const actor = await store.readActor(userId);
        if (!actor || actor.id !== userId || !["student", "tpo"].includes(actor.role ?? "")) throw new ScoutError("SCOUT_FORBIDDEN", "Combined discovery requires your saved student or placement officer account.");
        return { actor };
      })
      .addNode("parse_combined_criteria", async ({ actor }) => ({ plan: bindIntent(await model.parseCombinedIntent(query, { role: actor.role, collegeName: actor.collegeName }), query, actor) }))
      .addNode("query_lake_first", async ({ plan }) => {
        const [initialCards, , initialJobs] = await Promise.all([readLake(plan.company_filters), plan.alumni_filters ? readLake(plan.alumni_filters) : null, readJobs(plan)]);
        return { initialCards, initialJobs };
      })
      .addNode("discover_jobs", async ({ plan, initialCards, initialJobs }) => {
        if (classify(plan, initialCards, initialJobs).jobs.length >= 5) return {};
        jobDiscoveryAttempted = true;
        try {
          // "All jobs at startups" names no role: search for startup listings rather than the word "jobs".
          const found = await dependencies.jobs.refresh(userId, { ...searchFor(plan), query: targetJobQuery(plan, dependencies.context) });
          reasons.push(...found.errors); // Results are deliberately ignored: final database reads are authoritative.
        } catch (error) {
          if (error instanceof JobsError && error.code !== "JOB_SAVE_FAILED") { reasons.push(error.message); limited = true; }
          else throw new ScoutError("SCOUT_WRITE_FAILED", "New job listings could not be saved. No unsaved discovery result was returned.");
        }
        return {};
      })
      .addNode("discover_companies_contacts", async ({ plan }) => {
        // Find candidate employers first; numeric size and contacts are then
        // verified from their sources. The original bound filters still decide
        // eligibility, and the independent alumni question stays out of retrieval.
        const retrievalQuery = [plan.company_name, plan.company_filters.company_location, plan.company_filters.work_policy,
          plan.company_filters.industry, plan.startup_only ? "startup" : "company", "careers official website"].filter(Boolean).join(" ");
        await discover(plan.company_filters, plan.alumni_filters ? 2 : 3, retrievalQuery);
        return {};
      })
      .addNode("enrich_job_employers", async ({ plan }) => {
        // "Who do I contact" for the jobs found: look up the employers themselves (size,
        // startup status, work policy and a sourced contact), up to three, one search each.
        if (!plan.contact_required && !plan.company_filters.headcount_range && !plan.startup_only) return {};
        const city = plan.company_filters.company_location;
        const known = await readLake({ ...plan.company_filters, headcount_range: null, work_policy: null, industry: null });
        const fitting = (await readJobs(plan)).filter((job) => job.isOpen && (!city || !job.location || words(job.location, city)) && !dealbreaker(job));
        const employers = [...new Map([...fitting.filter((job) => (job.match?.matchedSkills.length ?? 0) > 0), ...fitting]
          .map((job) => [plain(job.companyName), job.companyName])).values()]
          .filter((name) => !known.some((card) => matchesCompanyName(card.company_name, name) && card.contact_id && card.action))
          .slice(0, 2);
        if (employers.length) dependencies.onProgress?.(`Looking up ${employers.join(" and ")}: size, startup status and who to contact.`);
        await Promise.all(employers.map((name) => discover({ ...plan.company_filters, company_name: name, headcount_range: null, work_policy: null, industry: null }, 1,
          [`"${name}"`, city, plan.startup_only ? "startup" : null, "employees founder HR recruiter"].filter(Boolean).join(" "))));
        return {};
      })
      .addNode("resolve_named_contacts", async ({ plan }) => {
        if (!plan.contact_required || modelUnavailable || !model.extractLeadPeople || !model.extractCompanyDetails) return {};
        const leads = promisingLeads(publicPages, plan.company_filters.company_location, 2);
        if (!leads.length) return {};
        try {
          const resolved = await resolveLeadContacts({ leads, model: { extractLeadPeople: model.extractLeadPeople.bind(model), extractCompanyDetails: model.extractCompanyDetails.bind(model) },
            search: async (text, options) => {
              if (publicUnavailable || searches >= 10) { limited = true; return []; }
              searches++;
              return dependencies.discovery.search(text, options);
            },
            save: async (batch) => {
              await store.upsertDiscoveries(userId, query, batch);
              if (batch.contacts.length) dependencies.onProgress?.(`Saved ${batch.contacts.length === 1 ? "a contact" : `${batch.contacts.length} contacts`} found on a job page.`, foundContacts(batch));
            }, onProgress: dependencies.onProgress });
          leadDomains.push(...resolved.domains);
          namedContacts = resolved.namedOnly;
        } catch (error) {
          if (!(error instanceof ScoutError)) throw error;
          if (error.code === "SCOUT_MODEL_UNAVAILABLE") modelUnavailable = true;
          limited = true;
        }
        return {};
      })
      .addNode("discover_alumni_alternative", async ({ plan }) => { if (plan.alumni_filters) await discover(plan.alumni_filters, 2); return {}; })
      .addNode("final_saved_reads", async ({ plan }) => {
        const exact = await readLake(plan.company_filters);
        // Related saved companies explain unknown criteria; they can never be exact matches without rechecking the original filters.
        const candidates = await readLake({ ...plan.company_filters, headcount_range: null, work_policy: null, industry: null });
        const alumni = plan.alumni_filters ? await readLake(plan.alumni_filters) : [];
        let leads: ScoutCard[] = [];
        if (leadDomains.length) { try { leads = await store.queryLake({ ...plan.company_filters, company_location: null, headcount_range: null, work_policy: null, industry: null }, { companyDomains: leadDomains }); } catch { throw new ScoutError("SCOUT_LAKE_READ_FAILED", "Scout could not reread the saved company and contact evidence."); } }
        const jobs = await readJobs(plan);
        // The student's dealbreakers apply here too ("no sales roles").
        const kept = jobs.filter((job) => !dealbreaker(job));
        if (kept.length < jobs.length) reasons.push(`${jobs.length - kept.length} roles set aside by your dealbreakers.`);
        // Roles with saved evidence for the student's skills come first.
        const ordered = [...kept.filter((job) => (job.match?.matchedSkills.length ?? 0) > 0), ...kept.filter((job) => !(job.match?.matchedSkills.length))];
        return { cards: dedupe([...leads, ...exact, ...candidates]), alumni, jobs: ordered };
      })
      .addNode("respond_saved_evidence", ({ plan, cards, jobs, alumni }) => {
        const matched = classify(plan, cards, jobs);
        const verifiedAlumni = plan.alumni_filters ? alumni.filter((card) => validContact(card, plan.alumni_filters!)) : [];
        if (!matched.jobs.length && !matched.contacts.length && !verifiedAlumni.length) unverified = mergeUnverifiedLeads(unverified, unverifiedSourceLeads(publicPages));
        if (!matched.jobs.length) reasons.push("No saved job currently proves every requested company and job criterion.");
        if (plan.contact_required && !matched.contacts.length) reasons.push("No exact company match has a contact with saved public evidence and an outreach channel.");
        if (plan.alumni_filters && !verifiedAlumni.length) reasons.push("No saved alumni contact proves the requested college, location and seniority.");
        if (matched.uncertain.length) reasons.push(...matched.uncertain.flatMap((entry) => entry.reasons));
        if (limited) reasons.push("Discovery used a bounded provider budget. These results do not represent every job or contact on the web.");
        // A page already shown as a named contact need not also appear as a raw web lead.
        unverified = unverified.filter((lead) => !namedContacts.some((named) => named.source_url === lead.source_url));
        const hasResults = !!(matched.jobs.length || matched.contacts.length || verifiedAlumni.length || matched.uncertain.length || unverified.length || namedContacts.length);
        const incomplete = !!(limited || reasons.length || matched.uncertain.length || unverified.length);
        return { result: { ...matched, alumni: dedupe(verifiedAlumni), ...(unverified.length ? { unverified_leads: unverified } : {}), ...(namedContacts.length ? { named_contacts: namedContacts } : {}), reasons: [...new Set(reasons)].slice(0, 24), used_external_search: searches > 0 || jobDiscoveryAttempted, discovery_limited: limited || !!unverified.length, status: hasResults ? incomplete ? "partial" : "complete" : "empty" } satisfies CombinedScoutResult };
      })
      .addEdge(START, "validate_actor").addEdge("validate_actor", "parse_combined_criteria").addEdge("parse_combined_criteria", "query_lake_first")
      .addEdge("query_lake_first", "discover_jobs").addEdge("discover_jobs", "discover_companies_contacts").addEdge("discover_companies_contacts", "enrich_job_employers").addEdge("enrich_job_employers", "resolve_named_contacts").addEdge("resolve_named_contacts", "discover_alumni_alternative")
      .addEdge("discover_alumni_alternative", "final_saved_reads").addEdge("final_saved_reads", "respond_saved_evidence").addEdge("respond_saved_evidence", END).compile();
    return (await graph.invoke({}, { recursionLimit: 16 })).result;
  } };
}
