import type { ScoutProgress } from "../agents/scout/found";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { isSameAppOrigin } from "../http/origin";
import { z } from "zod";
import type { TailoredCv } from "../../db/schema/profile-types";
import { CvGenerationError, GithubApiError } from "../agents/cv-generator/errors";
import { ScoutError } from "../agents/scout/errors";
import type { ScoutCard } from "../agents/scout/schemas";
import { isCombinedScoutQuery, type CombinedScoutResult } from "../agents/scout/combined-schemas";
import { outreachLabels, stageLabels } from "./presentation";
import { formatCombinedScoutResult, scoutCompanyItem, scoutContactItem, scoutResultSources, scoutUnverifiedItems } from "../agents/scout/presentation";
import type { UnverifiedScoutLead } from "../agents/scout/unverified";
import type { RelatedCompany } from "../agents/scout/companies";
import { sameAlumniCollege } from "../agents/scout/college";
import { hasAlumniRequest, normalizeAlumniWording } from "../agents/scout/alumni-language";
import { JobsError, type JobsResponse, type JobSearch } from "../jobs/types";
import { DashboardError } from "./read-model";
import type { DashboardCommandItem, DashboardCommandResult, DashboardRole, DashboardSnapshot } from "./types";
import type { JobMatch } from "../matching/types";
import { canonicalTechnology } from "../github/evidence";
import { isSemanticCandidateRequest,isIntelligenceRequest,simpleMatchingRequest,runMatchingCommand,runIntelligenceCommand,type PlacementCommandDependencies } from "./placement-commands";
import type { CampusProposal } from "../campus/proposals";
import type { ReviewedCampusScope } from "../campus/store";
import type { WorkspaceActor } from "../workspace/schemas";
import { applyPreferencePatch, describePreferences, emptyPreferences, hasPreferences, isPreferenceStatement, preferencePatchSchema, type CareerPreferences, type PreferencePatch } from "../preferences/schema";
import { assessJob } from "../preferences/evaluate";
import { relevanceScore } from "../matching/engine";
import { fallbackSearchPlan, jobSearchPlanSchema, providerQuery, workPolicyFit, workPolicyWords, type JobSearchPlan } from "../jobs/search-plan";

const stages = ["saved", "applied", "oa_received", "interview_scheduled", "offer_received", "rejected"] as const;
const outreachStages = ["lead_discovered_in_datalake", "contacted", "jd_shared", "dates_finalized", "drive_completed"] as const;
export const dashboardCommandSchema = z.strictObject({ role: z.enum(["student", "tpo", "company"]), text: z.string().trim().min(1).max(2000), jobId: z.uuid().optional(), forceNewCv:z.boolean().optional(), history: z.array(z.string().trim().min(1).max(2000)).max(4).optional() }).refine(value=>!value.forceNewCv||(value.role==="student"&&Boolean(value.jobId)&&/\b(?:cv|resume)\b/i.test(value.text)),"Fresh CV generation requires a selected student role.");
export const dashboardIntentSchema = z.strictObject({
  action: z.enum(["summary", "applications", "opportunities", "job_search", "contacts", "candidates", "candidate_matching", "intelligence", "outreach", "cv", "scout", "combined_scout", "campus_action", "help"]),
  jobQuery: z.string().trim().min(1).max(200).nullable(),
  stage: z.enum(stages).nullable(), outreachStage: z.enum(outreachStages).nullable(), channel: z.enum(["on_campus_tpo", "direct_off_campus"]).nullable(),
  location: z.string().trim().min(1).max(100).nullable(), workPolicy: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  terms: z.array(z.string().trim().min(1).max(60)).max(8), companyName: z.string().trim().min(1).max(150).nullable(), headcountRange: z.string().regex(/^\d{1,6}(?:-\d{1,6}|\+)$/).nullable(),
  alumniOnly: z.boolean(), myCollegeOnly: z.boolean(), seniority: z.enum(["cxo", "vp", "director", "manager", "recruiter", "ic", "vp_plus"]).nullable(), minCgpa: z.number().min(0).max(10).nullable(), verifiedCodeOnly: z.boolean(),
});
export type DashboardIntent = z.infer<typeof dashboardIntentSchema>;
export type DashboardCommandModel = {
  parseIntent(text: string, role: DashboardRole, actorId?: string): Promise<unknown>;
  /** Rewrites a refinement of earlier requests into one standalone request. */
  rewriteFollowUp?(history: string[], text: string, role: DashboardRole, actorId?: string): Promise<unknown>;
  invokeQuery?<T>(intent: DashboardIntent, execute: () => Promise<T>): Promise<T>;
  /** Turns a student's plain-words preference statement into a structured change. */
  extractPreferences?(text: string, current: CareerPreferences, actorId?: string): Promise<unknown>;
  /** Plans the provider searches for a job request; it never returns listings itself. */
  planJobSearch?(text: string, context: { preferences: CareerPreferences | null; skills: string[]; intent: DashboardIntent }, actorId?: string): Promise<unknown>;
};
type CommandDependencies = PlacementCommandDependencies & {
  load(role: DashboardRole): Promise<DashboardSnapshot>;
  model?: DashboardCommandModel;
  scout?(studentId: string, query: string, onProgress?: ScoutProgress): Promise<{ cards: ScoutCard[]; related_companies?: RelatedCompany[]; unverified_leads?: UnverifiedScoutLead[]; used_external_search: boolean; saved_match_count?: number; new_match_count?: number; discovery_notice?: string }>;
  combinedScout?(userId: string, query: string, onProgress?: ScoutProgress): Promise<CombinedScoutResult>;
  generateCv?(studentId: string, input: { target_role: string; job_description: string }): Promise<TailoredCv>;
  generateCvDraft?(studentId:string,jobId:string,input:{target_role:string;job_description:string},options:{forceNew:boolean}):Promise<{resume:TailoredCv;reused:boolean;generatedAt:string;sourceOnly?:boolean;github?:"none"|"not_found"}>;
  loadResumeTarget?(studentId: string, jobId: string): Promise<{ title: string; description: string } | null>;
  searchJobs?(userId: string, search: JobSearch): Promise<JobsResponse>;
  proposeCampus?(actor: WorkspaceActor, text: string, scope: ReviewedCampusScope): Promise<CampusProposal>;
  savePreferences?(studentId: string, value: CareerPreferences): Promise<CareerPreferences>;
};

/** Provider-free reading of common preference phrasing, used by the fictional preview. */
export function previewPreferencePatch(text: string): PreferencePatch {
  const patch: PreferencePatch = { add_locations: [], remove_locations: [], work_policies: null, add_roles: [], remove_roles: [], add_avoid_keywords: [], remove_avoid_keywords: [], add_avoid_companies: [], remove_avoid_companies: [] };
  const policies = (["remote", "hybrid", "onsite"] as const).filter((policy) => new RegExp(policy === "onsite" ? "\\bon-?site\\b" : `\\b${policy}\\b`, "i").test(text));
  if (policies.length && /\b(?:only|prefer|want|just)\b/i.test(text)) patch.work_policies = policies;
  for (const match of text.matchAll(/\b(?:no|avoid|exclude|skip|not)\s+(?:any\s+|more\s+)?([a-z][a-z-]*(?:\s(?!(?:roles?|jobs?|work|positions?)\b)[a-z][a-z-]*)?)(?=\s+(?:roles?|jobs?|work|positions?)\b|\s*(?:[,.;]|$|\band\b))/gi)) {
    if (!/^(?:remote|hybrid|on-?site)$/i.test(match[1])) patch.add_avoid_keywords.push(match[1].toLowerCase());
  }
  for (const match of text.matchAll(/\b(?:in|near|around)\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/g)) patch.add_locations.push(match[1]);
  return preferencePatchSchema.parse(patch);
}
const blankIntent = (): DashboardIntent => ({ action: "summary", jobQuery: null, stage: null, outreachStage: null, channel: null, location: null, workPolicy: null, terms: [], companyName: null, headcountRange: null, alumniOnly: false, myCollegeOnly: false, seniority: null, minCgpa: null, verifiedCodeOnly: false });

/** Exact built-in UI commands only. Any added wording retains model interpretation. */
function builtInIntent(text: string, role: DashboardRole): DashboardIntent | undefined {
  const commands: Record<DashboardRole, Record<string, Partial<DashboardIntent>>> = {
    student: { "show my application stages": { action: "applications" } },
    tpo: { "show our placement funnel": { action: "summary" }, "show students at the assessment stage": { action: "candidates", stage: "oa_received" } },
    company: { "find applicants with react skills": { action: "candidates", terms: ["React"] }, "show interview stages": { action: "applications", stage: "interview_scheduled" }, "show campus relationships": { action: "outreach" } },
  };
  const key = text.trim().toLowerCase();
  const command = Object.hasOwn(commands[role], key) ? commands[role][key] : undefined;
  return command ? dashboardIntentSchema.parse({ ...blankIntent(), ...command }) : undefined;
}
const isCv = (text: string) => /\b(?:cv|resume)\b/i.test(text);
const isSavedCvView = (text: string) => isCv(text) && /\bsaved\b/i.test(text) && !/\b(?:generate|create|regenerate|tailor|rewrite|update)\b/i.test(text);
const isSavedQuestion = (text: string) => /\b(?:saved|existing|my\s+applications?)\b/i.test(text);
export const isCampusChangeRequest = (text: string) => {
  const command = text.split(/[;\n]/)[0].trim();
  return /^(?:(?:please|kindly)\s+|(?:can|could|would)\s+you\s+|i(?:'d| would)\s+like\s+to\s+)?(?:create|make|add|edit|update|change|set|mark|record|schedule|reschedule|open|reopen|close|cancel|complete|advance|move|remove|clear)\b/i.test(command)
    && /\b(?:drives?|outreach|relationships?|partnerships?|contacted|jd shared|dates finalized|notes?)\b/i.test(command);
};
const isScout = (text: string) => {
  const query = normalizeAlumniWording(text);
  return !isSavedQuestion(text) && !/\b(?:jobs?|openings?|roles?)\b/i.test(query)
    && (/\b(?:find|search|discover|scout)\b.*\b(?:companies|startups|alumni|contacts|recruiters|founders|leads)\b/i.test(query)
      || /^\s*alumni\b|\b(?:show|list|check|who|look\s+for)\b.*\balumni\b/i.test(query));
};
/** A refinement of the previous request rather than a new topic. Deliberately narrow. */
export const isFollowUpRequest = (text: string) => {
  const value = text.trim();
  return /^(?:and|also|now|only|just|but|instead|same|what about|how about|what if|filter|narrow|exclude|except|without|sort|limit|show only|only show|show more|more|any|other|another|in|at|for|with|remote|hybrid|on-?site)\b/i.test(value)
    || /\b(?:those|these|them|ones|the same|instead|that one|this one|from (?:that|this) list|of them|more like (?:this|that|these|those)|(?:that|this) (?:company|role|job|opening|contact|person)|the (?:first|second|third|fourth|fifth|last|top) (?:one|job|role|opening|company|contact|result))\b/i.test(value)
    // A short chat reply such as "Pune?" or "remote too?" only makes sense next to the previous message.
    || /\?$/.test(value) && value.split(/\s+/).length <= 3;
};
const followUpSchema = z.strictObject({ request: z.string().trim().min(1).max(2000) });
const contains = (value: string | null | undefined, term: string) => (value ?? "").toLowerCase().includes(term.toLowerCase());
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
// Stored values (oa_received, direct_off_campus, jd_shared…) are shown with the dashboard's own words.
const readable: Record<string, string> = { ...stageLabels, ...outreachLabels, on_campus_tpo: "Campus", direct_off_campus: "Direct" };
const label = (value: string | null | undefined) => value ? readable[value] ?? value.replaceAll("_", " ") : "Not recorded";
const word = (text: string, term: string) => new RegExp(`(?:^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`, "i").test(text);

function matchDetail(match?: JobMatch): string {
  if (!match) return "";
  const eligibility = { meets_checked: "Meets checked criteria", does_not_meet: "Unmet required criteria", needs_review: "Eligibility needs review" }[match.eligibility];
  const evidence = match.matchedSkills.slice(0, 5).map((entry) => `${entry.skill} (${entry.sources.map((source) => source.kind === "github" ? `GitHub: ${source.label}` : "saved profile").join(", ")})`).join("; ");
  return ` · ${eligibility}${evidence ? ` · Evidence: ${evidence}` : " · No matching skill evidence recorded"}${match.missingSkills.length ? ` · Missing evidence: ${match.missingSkills.slice(0, 5).join(", ")}` : ""}`;
}

/** Deliberately limited local interpretation for fictional examples; never calls AI or search. */
export function parseDemoDashboardIntent(text: string, snapshot: DashboardSnapshot): DashboardIntent {
  const intent = blankIntent();
  const query = text.toLowerCase();
  intent.action = isCv(text) ? "cv" : /\b(?:outreach|relationships?|campus partnerships?)\b/.test(query) ? "outreach" : /\b(?:candidates|applicants|students|cohort|shortlist)\b/.test(query) ? "candidates" : hasAlumniRequest(query) || /\b(?:contacts?|recruiters?|founders?)\b/.test(query) ? "contacts" : /\b(?:applications?|interviews?|assessments?|offers?|rejected|saved)\b/.test(query) ? "applications" : /\b(?:roles?|jobs?|opportunities|startups?|companies)\b/.test(query) ? "opportunities" : "summary";
  if (/\boffers?\b/.test(query)) intent.stage = "offer_received";
  else if (/\b(?:reject\w*|not selected)\b/.test(query)) intent.stage = "rejected";
  else if (/\binterviews?\b/.test(query)) intent.stage = "interview_scheduled";
  else if (/\b(?:assessment\w*|oa)\b/.test(query)) intent.stage = "oa_received";
  else if (/\bapplied\b/.test(query)) intent.stage = "applied";
  else if (/\bsaved\b/.test(query)) intent.stage = "saved";
  intent.channel = /\b(?:direct|off[ -]campus)\b/.test(query) ? "direct_off_campus" : /\bcampus\b/.test(query) ? "on_campus_tpo" : null;
  intent.workPolicy = /\bhybrid\b/.test(query) ? "hybrid" : /\bremote\b/.test(query) ? "remote" : /\bonsite\b/.test(query) ? "onsite" : null;
  const locations = [...new Set([...snapshot.jobs.map((row) => row.location), ...snapshot.contacts.map((row) => row.location), "Mumbai", "Bengaluru", "Bangalore", "Delhi", "Pune", "Chennai", "Hyderabad", "Kolkata"])].filter((value): value is string => !!value);
  intent.location = locations.find((location) => word(text, location)) ?? null;
  intent.alumniOnly = hasAlumniRequest(query);
  intent.myCollegeOnly = intent.alumniOnly && /\b(?:my|our)\b/.test(query);
  intent.seniority = /\bvp\+|\bvp plus|\bvp(?:\s+level)?\s+and\s+above\b|\bsenior alumni/.test(normalizeAlumniWording(query)) ? "vp_plus" : /\b(?:founder|cxo|cto|ceo)\b/.test(query) ? "cxo" : /\bvp\b/.test(query) ? "vp" : /\bdirector\b/.test(query) ? "director" : /\brecruiters?\b/.test(query) ? "recruiter" : null;
  intent.headcountRange = text.match(/\b(\d{1,6}-\d{1,6}|\d{1,6}\+)/)?.[1] ?? null;
  intent.companyName = snapshot.companies.find((company) => contains(text, company.name.replace(/\s*\(demo\)/i, "")) || word(text, company.name.split(" ")[0]))?.name ?? null;
  const knownSkills = [...new Set(["Python", "Java", "JavaScript", "Go", "Rust", "C++", "C#", "AWS", "Kubernetes", "FastAPI", "Spring Boot", ...snapshot.jobs.flatMap((job) => job.keywords), ...snapshot.students.flatMap((student) => [...student.skills, ...student.projects.flatMap((project) => project.technologies)])])];
  intent.terms = knownSkills.filter((skill) => word(text, skill)).slice(0, 8);
  const explicitTechnology = text.match(/\b(?:with|using)\s+(.{1,60}?)(?:\s+(?:in|at|above|cgpa)\b|[?.!]|$)/i)?.[1]?.trim();
  if (explicitTechnology && !intent.terms.length && !/\b(?:assessments?|invitations?|interviews?|offers?|applications?|people|employees|hybrid|remote|onsite|work|cgpa|verified|github|repositories|repos|code|evidence)\b|^\d/i.test(explicitTechnology)) intent.terms = explicitTechnology.split(/\s+and\s+|,/i).map((term) => term.trim()).filter(Boolean).slice(0, 8);
  intent.verifiedCodeOnly = /\b(?:verified|github|repositories|repos|code)\b/.test(query);
  const minimumCgpa = text.match(/\b(?:cgpa(?:\s+(?:above|over|at least|>=))?|minimum cgpa)\s*([0-9](?:\.\d{1,2})?)/i)?.[1];
  intent.minCgpa = minimumCgpa === undefined ? null : Number(minimumCgpa);
  intent.outreachStage = /\bcontacted\b/.test(query) ? "contacted" : /\b(?:jd shared|description shared)\b/.test(query) ? "jd_shared" : /\bdates finalized\b/.test(query) ? "dates_finalized" : /\bcompleted\b/.test(query) ? "drive_completed" : /\b(?:new leads|uncontacted|discovered)\b/.test(query) ? "lead_discovered_in_datalake" : null;
  return intent;
}

/** A saved dealbreaker (for example "sales") sets a role aside here too. The question itself decides city and work style. */
function crossesDealbreaker(snapshot: DashboardSnapshot, job: DashboardSnapshot["jobs"][number]) {
  if (snapshot.role !== "student" || !hasPreferences(snapshot.preferences)) return false;
  return assessJob({ ...job, description: job.description ?? "" }, { ...snapshot.preferences!, locations: [], workPolicies: [] }).setAside.length > 0;
}

export function queryDashboardSnapshot(snapshot: DashboardSnapshot, intent: DashboardIntent): DashboardCommandResult {
  const result = (kind: DashboardCommandResult["kind"], title: string, items: DashboardCommandItem[]): DashboardCommandResult => ({ kind, title, mode: snapshot.mode, message: `${items.length} ${snapshot.mode === "demo" ? "sample " : ""}result${items.length === 1 ? "" : "s"} from ${snapshot.mode === "demo" ? "fictional saved records" : "your authorized saved records"}.`, items: items.slice(0, 30) });
  const matchesTerms = (text: string) => intent.terms.every((term) => contains(text, term));
  const matchesCompany = (name: string) => !intent.companyName || contains(name, intent.companyName);
  if (intent.action === "applications") return result("applications", "Application pipeline", snapshot.applications.filter((row) => (!intent.stage || row.stage === intent.stage) && (!intent.channel || row.channel === intent.channel) && (!intent.location || contains(row.location, intent.location)) && (!intent.workPolicy || row.workPolicy === intent.workPolicy) && matchesCompany(row.companyName) && matchesTerms(`${row.jobTitle} ${snapshot.jobs.find((job) => job.id === row.jobId)?.keywords.join(" ") ?? ""}`)).map((row) => ({ id: row.id, title: row.jobTitle, subtitle: `${row.companyName} · ${row.studentName}`, detail: `${label(row.stage)} · ${label(row.channel)}`, badge: label(row.stage) })));
  if (intent.action === "opportunities") return result("opportunities", "Matching roles", snapshot.jobs.filter((row) =>
    (snapshot.mode !== "live" || snapshot.role !== "student" || (row.isOpen !== false && row.match?.level !== "experienced" && row.match?.eligibility !== "does_not_meet"))
    && (!intent.channel || row.channel === intent.channel) && (!intent.location || contains(row.location, intent.location))
    && (!intent.workPolicy || row.workPolicy === intent.workPolicy) && matchesCompany(row.companyName)
    && (!intent.headcountRange || snapshot.companies.find((company) => company.id === row.companyId)?.headcountRange === intent.headcountRange)
    && matchesTerms(`${row.title} ${row.keywords.join(" ")}`)
    && !crossesDealbreaker(snapshot, row))
    .map((row) => ({ id: row.id, title: row.title, subtitle: row.companyName, detail: `${row.location ?? "Location not recorded"} · ${row.workPolicy ?? "Policy not recorded"} · ${row.keywords.join(", ")}` + matchDetail(row.match), badge: label(row.channel) })));
  if (intent.action === "contacts" || intent.action === "scout") return result("contacts", "Contacts and alumni", snapshot.contacts.filter((row) => (!intent.alumniOnly || row.isAlumni) && (!intent.myCollegeOnly || sameAlumniCollege(row.alumniCollegeName ?? "", snapshot.viewer.collegeName)) && (!intent.seniority || (intent.seniority === "vp_plus" ? ["vp", "cxo"].includes(row.seniorityLevel ?? "") : row.seniorityLevel === intent.seniority)) && (!intent.location || contains(row.location, intent.location)) && matchesCompany(row.companyName) && (!intent.workPolicy || snapshot.companies.find((company) => company.id === row.companyId)?.workPolicy === intent.workPolicy) && (!intent.headcountRange || snapshot.companies.find((company) => company.id === row.companyId)?.headcountRange === intent.headcountRange)).map((row) => ({ id: row.id, title: row.fullName, subtitle: `${row.jobTitle} · ${row.companyName}`, detail: `${row.location ?? "Location not recorded"} · ${row.isAlumni ? `Alumnus: ${row.alumniCollegeName ?? "college not recorded"}` : "No alumni link recorded"}`, badge: row.email ? "Published email" : "LinkedIn", href: row.email ? `mailto:${row.email}` : row.linkedinUrl })));
  if (intent.action === "candidates") {
    if (snapshot.role === "student") throw new DashboardError("COMMAND_FORBIDDEN", "Candidate search is available to placement officers and company representatives.", 403);
    const matchingApplications = (studentId: string) => {
      if (!intent.companyName && !intent.stage && !intent.channel) return true;
      return snapshot.applications.some((application) => application.studentId === studentId && matchesCompany(application.companyName) && (!intent.stage || application.stage === intent.stage) && (!intent.channel || application.channel === intent.channel));
    };
    const matchesSkills = (row: DashboardSnapshot["students"][number]) => {
      const skills = new Set([...(intent.verifiedCodeOnly ? [] : row.skills), ...row.projects.flatMap((project) => project.technologies)].map(canonicalTechnology));
      return intent.terms.every((term) => skills.has(canonicalTechnology(term)));
    };
    return result("candidates", "Matching students", snapshot.students.filter((row) => (!intent.verifiedCodeOnly || row.projects.length > 0) && (intent.minCgpa === null || (row.cgpa !== null && row.cgpa >= intent.minCgpa)) && matchesSkills(row) && matchingApplications(row.id)).map((row) => ({ id: row.id, title: row.fullName, subtitle: row.collegeName, detail: `${row.skills.join(", ") || "Skills not recorded"} · ${row.projects.length} saved public ${row.projects.length === 1 ? "repository" : "repositories"}`, badge: row.cgpa === null ? "CGPA not recorded" : `${row.cgpa.toFixed(2)} CGPA` })));
  }
  if (intent.action === "outreach") return result("outreach", "College relationships", snapshot.outreach.filter((row) => (!intent.outreachStage || row.stage === intent.outreachStage) && matchesCompany(row.companyName)).map((row) => ({ id: row.id, title: row.companyName, subtitle: row.collegeName, detail: `${label(row.stage)} · ${row.contactName ?? "Contact not recorded"}`, badge: label(row.stage) })));
  if (intent.action === "help") return { kind: "help", title: "Ask about your dashboard", message: "Try applications by stage, roles by location and technology, alumni contacts, or a CV for a selected role.", mode: snapshot.mode, items: [] };
  return result("summary", "Placement overview", stages.map((stage) => ({ id: stage, title: label(stage), subtitle: (() => { const count = snapshot.applications.filter((row) => row.stage === stage).length; return `${count} application${count === 1 ? "" : "s"}`; })(), detail: snapshot.role === "student" ? "Your saved pipeline" : snapshot.role === "tpo" ? "Your college cohort" : "Applicants to your company" })));
}

export function createDashboardCommandService(dependencies: CommandDependencies) {
  return { async run(value: unknown, status: ScoutProgress = () => {}): Promise<DashboardCommandResult> {
    type CommandRequest = z.infer<typeof dashboardCommandSchema>;
    const State = Annotation.Root({
      value: Annotation<unknown>(), request: Annotation<CommandRequest>(), snapshot: Annotation<DashboardSnapshot>(),
      intent: Annotation<DashboardIntent>(), result: Annotation<DashboardCommandResult>(), interpretedAs: Annotation<string | undefined>(),
      preferenceTurn: Annotation<boolean | undefined>(),
    });

    async function resume(snapshot: DashboardSnapshot, { role, text, jobId, forceNewCv=false }: CommandRequest): Promise<DashboardCommandResult> {
      if (role !== "student") throw new DashboardError("COMMAND_FORBIDDEN", "CV generation requires a student's own dashboard.", 403);
      if (snapshot.mode === "demo") {
        const saved = snapshot.applications.find((row) => row.cv && (!jobId || row.jobId === jobId));
        return saved?.cv ? { kind: "cv", title: "Saved sample CV", message: "This is the saved fictional sample CV, authored for the preview. No new AI generation was performed.", mode: "demo", items: [], resume: saved.cv } : { kind: "help", title: "No saved sample CV", message: "The preview has a saved sample CV for Full Stack Developer. Select that role to view it; live CV generation requires sign-in and provider setup.", mode: "demo", items: [] };
      }
      if (isSavedCvView(text)) {
        if (jobId && !snapshot.jobs.some((job) => job.id === jobId)) throw new DashboardError("JOB_NOT_AVAILABLE", "This role is unavailable in your dashboard. Choose one of the saved roles and retry.", 403);
        const saved = snapshot.applications.find((application) => application.studentId === snapshot.viewer.id && application.cv && (!jobId || application.jobId === jobId));
        if (!saved?.cv) throw new DashboardError("CV_NOT_SAVED", "No CV is saved for this role. Use its Generate CV action to create one.", 404);
        return { kind: "cv", title: "Saved CV", message: "Loaded your saved application CV. No new AI generation was performed.", mode: "live", items: [], resume: saved.cv };
      }
      if (!jobId) throw new DashboardError("JOB_REQUIRED", "Select a role and use its Generate CV action so the assistant has the saved job description.");
      const job = snapshot.jobs.find((row) => row.id === jobId);
      if (!job) throw new DashboardError("JOB_NOT_AVAILABLE", "This role is unavailable in your dashboard. Choose one of the saved roles and retry.", 403);
      if (!dependencies.generateCv&&!dependencies.generateCvDraft) throw new DashboardError("COMMAND_UNAVAILABLE", "CV generation is unavailable. Configure the AI provider and saved GitHub profile, then retry.", 503);
      const target = await dependencies.loadResumeTarget?.(snapshot.viewer.id, jobId) ?? job;
      status(forceNewCv?"Generating a fresh CV draft from your current evidence.":"Checking for an unchanged private draft before generating a CV.");
      const input={target_role:target.title,job_description:target.description};
      const draft=dependencies.generateCvDraft?await dependencies.generateCvDraft(snapshot.viewer.id,jobId,input,{forceNew:forceNewCv}):undefined;
      const resume=draft?.resume??await dependencies.generateCv!(snapshot.viewer.id,input);
      return { kind: "cv", title: "Tailored ATS CV", message: (draft?.sourceOnly?`${draft.reused?"Opened your existing source-based draft":"Created a source-based draft"} after unsupported AI wording was removed. Original profile facts and repository evidence were kept; review and edit the conservative wording before using it.${draft.reused?" No new AI generation was needed.":""}`:draft?.reused?"Opened your existing draft: the profile, role and GitHub evidence still match. No new AI generation was needed.":"Created from your saved profile and GitHub evidence for the selected role. Review the content before using it.")
          + (draft?.github === "none" ? " No GitHub account is linked, so this CV uses your profile only. Add a GitHub username in Edit profile to include your projects." : draft?.github === "not_found" ? " GitHub has no user with the username in your profile, so projects were left out. Check it in Edit profile." : "")
        + (job.needsRecheck ? " This CV uses the saved job description; check the original listing to confirm the opening is still available." : ""), mode: "live", items: [], resume, ...(draft?{cvDraft:{reused:draft.reused,generatedAt:draft.generatedAt,...(draft.sourceOnly?{sourceOnly:true}:{})}}:{}) };
    }
    async function scout(snapshot: DashboardSnapshot, { role, text }: CommandRequest): Promise<DashboardCommandResult> {
      if (role === "company") throw new DashboardError("COMMAND_FORBIDDEN", "External Scout discovery is available to students and placement officers. Use candidate or college relationship queries here.", 403);
      if (!dependencies.scout) throw new DashboardError("COMMAND_UNAVAILABLE", "Scout is unavailable. Configure the discovery and AI providers, then retry.", 503);
      status("Running Scout against the shared data lake; external discoveries are saved before results return.");
      const found = await dependencies.scout(snapshot.viewer.id, text, status);
      const alumni = hasAlumniRequest(text);
      const unverified = scoutUnverifiedItems(found.unverified_leads);
      const leadNotice = unverified.length ? ` ${unverified.length} unverified web leads are shown with source links for you to review.` : "";
      if (!alumni && found.related_companies) return { kind: "discovery", title: "Company search results", mode: "live",
        message: `${found.cards.length} verified company match${found.cards.length === 1 ? "" : "es"}. ${found.related_companies.length ? `${found.related_companies.length} saved company lead${found.related_companies.length === 1 ? " needs" : "s need"} confirmation and ${found.related_companies.length === 1 ? "is" : "are"} marked separately.` : ""} ${found.used_external_search ? "Checked company-specific public pages and official websites." : "Reused matching saved companies."} ${found.discovery_notice ?? ""}${leadNotice}`.trim(),
        items: [...found.cards.map((card) => scoutCompanyItem(card)), ...found.related_companies.map(({ card, reasons }) => scoutCompanyItem(card, reasons)), ...unverified].slice(0, 50),
      };
      const counts = found.saved_match_count !== undefined && found.new_match_count !== undefined ? ` ${found.saved_match_count} already saved; ${found.new_match_count} newly discovered and saved for future searches.` : "";
      let message = alumni
        ? `${found.cards.length ? `${found.cards.length} verified alumni match${found.cards.length === 1 ? "" : "es"}.` : "No verified alumni matched your college and requested criteria."} ${found.used_external_search ? "Checked saved records and public search." : "Checked saved records."}${found.cards.length ? counts : ""} Verified matches require published college, role and location evidence where requested.`
        : `${found.cards.length} saved data lake results. ${found.used_external_search ? "External discovery ran; confirmed records were saved before responding." : "Matched existing data lake records."}${!found.cards.length ? " No saved record proves every requested criterion." : ""}`;
      if (found.discovery_notice) message += ` ${found.discovery_notice}`;
      message += leadNotice;
      const savedItems = found.cards.slice(0, 30).map((card) => alumni ? scoutContactItem(card, true) : ({ id: `${card.company_id}:${card.contact_id ?? "company"}`, title: card.contact_name ?? card.company_name, subtitle: `${card.title ?? "Company record"} · ${card.company_name}`, detail: `${card.headcount_range ?? "Size not recorded"} · ${card.work_policy ?? "Policy not recorded"} · ${card.company_location ?? "Location not recorded"}${card.is_alumni ? ` · Alumni: ${card.alumni_college_name ?? "college not recorded"}` : ""}`, sources: scoutResultSources(card), ...(card.action ? { href: card.action.url } : {}) }));
      return { kind: "contacts", title: alumni ? "Alumni from your college" : "Scout results", mode: "live", message, items: [...savedItems, ...unverified].slice(0, 50) };
    }
    async function discoverJobs(snapshot: DashboardSnapshot, intent: DashboardIntent, text: string): Promise<DashboardCommandResult> {
      if (snapshot.role === "company") throw new DashboardError("COMMAND_FORBIDDEN", "Use candidate and college relationship queries in the company workspace.", 403);
      if (!dependencies.searchJobs) throw new DashboardError("COMMAND_UNAVAILABLE", "Job discovery is unavailable. Use the role search below or ask an administrator to check provider setup.", 503);
      const skills = snapshot.students.find((row) => row.id === snapshot.viewer.id)?.skills ?? [];
      // 1. Plan: turn the request (plus saved preferences and skills) into a few targeted provider searches.
      let plan: JobSearchPlan;
      if (dependencies.model?.planJobSearch) {
        status("Planning searches around your request, preferences and skills.");
        const planned = jobSearchPlanSchema.safeParse(await dependencies.model.planJobSearch(text, { preferences: snapshot.preferences ?? null, skills: skills.slice(0, 12), intent }, snapshot.viewer.id));
        plan = planned.success ? planned.data : fallbackSearchPlan(intent, text);
      } else {
        if (!intent.jobQuery) throw new DashboardError("JOB_QUERY_REQUIRED", "Include the role or skill you want to find.");
        plan = fallbackSearchPlan(intent, text);
      }
      const execute = async (): Promise<DashboardCommandResult> => {
        type Found = Awaited<ReturnType<NonNullable<CommandDependencies["searchJobs"]>>>["jobs"][number];
        const found = new Map<string, Found>(), errors = new Set<string>(), searched: string[] = [];
        // 2. Fetch: each search saves new provider listings before they are read back.
        const search = async (value: string, location: string | null) => {
          const query = providerQuery(value, plan.level);
          searched.push(`“${query}”${location ? ` in ${location}` : ""}`);
          try { return { result: await dependencies.searchJobs!(snapshot.viewer.id, { query, ...(location ? { location } : {}) }) }; }
          catch (error) { return { error }; }
        };
        // Results are merged in plan order (most specific first), whatever order they arrive in.
        const merge = (outcomes: Awaited<ReturnType<typeof search>>[]) => {
          for (const outcome of outcomes) {
            if ("error" in outcome) {
              if (!(outcome.error instanceof JobsError)) throw outcome.error;
              if (plan.queries.length > 1 || found.size) errors.add(outcome.error.message);
              continue;
            }
            for (const job of outcome.result.jobs) if (!found.has(job.id)) found.set(job.id, job);
            for (const error of outcome.result.errors) errors.add(error);
          }
          // As before: a lone search that fails with nothing found is an error; otherwise failures become notes.
          const failure = outcomes.find((outcome) => "error" in outcome);
          if (failure && "error" in failure && plan.queries.length === 1 && !found.size) throw failure.error;
        };
        const run = async (value: string, location: string | null) => merge([await search(value, location)]);
        status(`Searching job providers for ${plan.queries.map((value) => `“${providerQuery(value, plan.level)}”`).join(", ")}${plan.location ? ` in ${plan.location}` : ""}.`);
        merge(await Promise.all(plan.queries.map((value) => search(value, plan.location))));
        // 3. Filter gently and 4. rank against what the student actually asked for.
        // The request decides city and work style (the plan already used saved ones to fill gaps);
        // saved dealbreakers and target roles still apply.
        const preferences = hasPreferences(snapshot.preferences) ? { ...snapshot.preferences, locations: [], workPolicies: [] } : null;
        const rankingQuery = [plan.queries[0], ...plan.must_have_skills].join(" ");
        const evaluate = () => [...found.values()].filter((job) => job.isOpen !== false && (!intent.companyName || contains(job.companyName, intent.companyName))).map((job) => {
          const relevance = (job.match ? relevanceScore(job, job.match, { query: rankingQuery }) : 0)
            + (plan.level !== "any" && job.match?.level === plan.level ? 10 : 0)
            + plan.must_have_skills.filter((skill) => job.match?.matchedSkills.some((row) => canonicalTechnology(row.skill) === canonicalTechnology(skill)) || new RegExp(`(?<![A-Za-z0-9])${skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`, "i").test(`${job.title}\n${job.description ?? ""}`)).length * 6;
          return { job, relevance, policy: workPolicyFit({ ...job, description: job.description ?? "" }, plan.work_policy), assessment: assessJob({ ...job, description: job.description ?? "" }, preferences) };
        });
        let rows = evaluate();
        const suitable = () => rows.filter((row) => row.policy !== "mismatch" && !row.assessment.setAside.length);
        // 5. Broaden once: a city can be too narrow for student roles.
        let broadened = false;
        if (suitable().length < 5 && plan.location) { broadened = true; await run(plan.queries[0], null); rows = evaluate(); }
        // Spread results across employers: at most two per company before any company gets a third.
        const ranked = suitable().sort((a, b) => b.relevance - a.relevance);
        const perCompany = new Map<string, number>();
        const kept = ranked.map((row) => { const key = row.job.companyName.trim().toLowerCase(); const seen = perCompany.get(key) ?? 0; perCompany.set(key, seen + 1); return { row, round: Math.floor(seen / 2) }; })
          .sort((a, b) => a.round - b.round).map(({ row }) => row);
        // Only roles with saved evidence for at least one required skill count as suiting the student.
        const withEvidence = kept.filter((row) => (row.job.match?.matchedSkills.length ?? 0) > 0).length;
        const setAside = rows.filter((row) => row.assessment.setAside.length).length;
        const otherPolicy = rows.filter((row) => row.policy === "mismatch" && !row.assessment.setAside.length).length;
        const notes = [
          `Searched ${searched.join(", ")}: ${plural(found.size, "listing")} found, ${kept.length} match${kept.length === 1 ? "es" : ""} your request${kept.length ? `, ${withEvidence} with saved evidence for your skills` : ""}.`,
          broadened ? `Few matched in ${plan.location}, so I also searched without a city.` : "",
          setAside ? `${plural(setAside, "role")} set aside by your dealbreakers.` : "",
          otherPolicy && plan.work_policy ? `${plural(otherPolicy, "role")} hidden because ${otherPolicy === 1 ? "it states" : "they state"} a work style other than ${workPolicyWords[plan.work_policy]}.` : "",
          kept.some((row) => row.policy === "unknown") && plan.work_policy ? `Some listings don’t state a work style; check before applying.` : "",
          snapshot.role === "student" ? "Student matches exclude experienced roles; internships and entry-level roles rank first." : "",
          ...[...errors],
        ].filter(Boolean);
        return { kind: "opportunities", title: "Jobs found for you", mode: "live", message: notes.join(" "),
          items: kept.slice(0, 30).map(({ job, policy, assessment }) => ({ id: job.id, title: job.title, subtitle: job.companyName,
            detail: [job.location ?? "Location not stated", job.workPolicy ?? (policy === "unknown" ? `Work style not stated (you asked for ${workPolicyWords[plan.work_policy!]})` : "Work policy not stated")].join(" · ")
              + (assessment.fits[0] ? `. ${assessment.fits[0]}` : "") + matchDetail(job.match) + (assessment.openQuestions[0] ? ` Check: ${assessment.openQuestions[0]}.` : ""),
            badge: job.source, href: job.applyUrl })) };
      };
      return dependencies.model?.invokeQuery ? dependencies.model.invokeQuery({ ...intent, jobQuery: intent.jobQuery ?? plan.queries[0] }, execute) : execute();
    }
    async function combinedScout(snapshot: DashboardSnapshot, { text }: CommandRequest): Promise<DashboardCommandResult> {
      if (snapshot.role === "company") throw new DashboardError("COMMAND_FORBIDDEN", "External discovery is available to students and placement officers. Use candidate and college relationship queries here.", 403);
      if (!dependencies.combinedScout) throw new DashboardError("COMMAND_UNAVAILABLE", "Combined discovery is unavailable. Check the job, public discovery and AI provider configuration.", 503);
      status("Checking saved jobs, company criteria, public contacts and alumni before bounded discovery.");
      return formatCombinedScoutResult(await dependencies.combinedScout(snapshot.viewer.id, text, status));
    }
    // A new graph owns each command's authorized snapshot, status stream and result.
    const graph = new StateGraph(State)
      .addNode("validate_request", (state) => {
        const parsed = dashboardCommandSchema.safeParse(state.value);
        if (!parsed.success) throw new DashboardError("COMMAND_INVALID", "Enter a command of up to 2,000 characters and a valid dashboard role.");
        return { request: parsed.data };
      })
      .addNode("load_scope", async (state) => {
        status("Loading dashboard records.");
        const snapshot = await dependencies.load(state.request.role);
        if (snapshot.role !== state.request.role) throw new DashboardError("COMMAND_FORBIDDEN", "This command does not match your authenticated dashboard.", 403);
        return { snapshot };
      })
      .addNode("resolve_follow_up", async (state) => {
        const { request, snapshot } = state;
        const history = request.history ?? [];
        if (!history.length || request.forceNewCv || !isFollowUpRequest(request.text)) return {};
        let rewritten: string;
        if (snapshot.mode === "demo" || !dependencies.model?.rewriteFollowUp) {
          // Fictional preview: deterministic and provider-free.
          rewritten = `${history.at(-1)} ${request.text}`.slice(0, 2000);
        } else {
          status("Connecting this follow-up to your previous request.");
          const parsed = followUpSchema.safeParse(await dependencies.model.rewriteFollowUp(history, request.text, request.role, snapshot.viewer.id));
          if (!parsed.success) return {};
          rewritten = parsed.data.request;
        }
        if (rewritten === request.text) return {};
        status(`Treating this as a follow-up: “${rewritten}”`);
        return { request: { ...request, text: rewritten }, interpretedAs: rewritten };
      })
      .addNode("interpret", async (state) => {
        const { snapshot, request: { text, role } } = state;
        if (role === "student" && isPreferenceStatement(text)) return { intent: blankIntent(), preferenceTurn: true };
        if (snapshot.mode === "live" && role !== "student" && isCampusChangeRequest(text)) return { intent: { ...blankIntent(), action: "campus_action" as const } };
        if(isIntelligenceRequest(text))return {intent:{...blankIntent(),action:"intelligence" as const}};
        const semantic=isSemanticCandidateRequest(text);
        if(semantic&&simpleMatchingRequest(snapshot,state.request))return {intent:{...blankIntent(),action:"candidate_matching" as const}};
        if (snapshot.mode === "demo") {
          if(semantic)return {intent:{...blankIntent(),action:"candidate_matching" as const}};
          status("Querying fictional sample records.");
          return { intent: parseDemoDashboardIntent(text, snapshot) };
        }
        if (!semantic&&isCv(text)) return { intent: { ...blankIntent(), action: "cv" as const } };
        if (!semantic&&isCombinedScoutQuery(text)) return { intent: { ...blankIntent(), action: "combined_scout" as const } };
        if (!semantic&&isScout(text)) return { intent: { ...blankIntent(), action: "scout" as const } };
        const shortcut = builtInIntent(text, role);
        if (shortcut) return { intent: shortcut };
        if (!dependencies.model) throw new DashboardError("COMMAND_UNAVAILABLE", "The dashboard assistant is unavailable. Configure the AI provider or use the dashboard filters.", 503);
        status("Interpreting the request within your saved dashboard permissions.");
        const parsed = dashboardIntentSchema.safeParse(await dependencies.model.parseIntent(text, role, snapshot.viewer.id));
        if (!parsed.success) throw new DashboardError("COMMAND_MODEL_INVALID", "The assistant could not interpret that request safely. Try a shorter query or use the dashboard filters.", 502);
        if (isSavedQuestion(text) && ["job_search", "scout", "combined_scout"].includes(parsed.data.action)) throw new DashboardError("COMMAND_MODEL_INVALID", "This request asks for saved records. Retry using a saved-role, contact or application filter.", 502);
        return { intent: semantic?{...parsed.data,action:"candidate_matching" as const}:parsed.data };
      })
      .addNode("resume", async (state) => ({ result: await resume(state.snapshot, state.request) }))
      .addNode("scout", async (state) => ({ result: await scout(state.snapshot, state.request) }))
      .addNode("job_search", async (state) => ({ result: await discoverJobs(state.snapshot, state.intent, state.request.text) }))
      .addNode("combined_scout", async (state) => ({ result: await combinedScout(state.snapshot, state.request) }))
      .addNode("candidate_matching",async(state)=>({result:await runMatchingCommand(state.snapshot,state.request,state.intent,dependencies,status)}))
      .addNode("intelligence",async(state)=>({result:await runIntelligenceCommand(state.snapshot,state.intent,dependencies)}))
      .addNode("campus_action", async (state) => {
        const { snapshot, request } = state;
        if (!dependencies.proposeCampus) throw new DashboardError("COMMAND_UNAVAILABLE", "Campus review is unavailable. Use the campus forms and try again later.", 503);
        if (snapshot.role === "student") throw new DashboardError("COMMAND_FORBIDDEN", "Campus changes require a placement or company account.", 403);
        const scope: ReviewedCampusScope = snapshot.role === "tpo" ? { role: "tpo", collegeName: snapshot.viewer.collegeName } : snapshot.viewer.companyId ? { role: "company", companyId: snapshot.viewer.companyId } : (() => { throw new DashboardError("COMMAND_FORBIDDEN", "Your company assignment is unavailable.", 403); })();
        status("Preparing a campus change for your review. Nothing is saved yet.");
        const proposal = await dependencies.proposeCampus({ userId: snapshot.viewer.id, role: snapshot.role }, request.text, scope);
        return { result: { kind: "outreach" as const, title: "Review proposed campus change", message: "Review each change before confirming. No message is sent, and nothing changes until you confirm.", mode: "live" as const, items: [], proposal } };
      })
      .addNode("preferences", async (state) => {
        const { snapshot, request } = state;
        const current = snapshot.preferences ?? emptyPreferences();
        let patch: PreferencePatch;
        if (snapshot.mode === "demo") patch = previewPreferencePatch(request.text);
        else {
          if (!dependencies.model?.extractPreferences || !dependencies.savePreferences) throw new DashboardError("COMMAND_UNAVAILABLE", "Preferences can't be updated right now. Try again shortly.", 503);
          status("Updating what you want next.");
          const parsed = preferencePatchSchema.safeParse(await dependencies.model.extractPreferences(request.text, current, snapshot.viewer.id));
          if (!parsed.success) throw new DashboardError("COMMAND_MODEL_INVALID", "I couldn't read that as a preference. Try something like “only remote or Bengaluru, no sales roles”.", 502);
          patch = parsed.data;
        }
        const next = applyPreferencePatch(current, patch);
        if (snapshot.mode === "live") await dependencies.savePreferences!(snapshot.viewer.id, next);
        const lines = describePreferences(next);
        return { result: { kind: "preferences" as const, title: "What you want next", mode: snapshot.mode,
          message: `${snapshot.mode === "demo" ? "Preview only: nothing is saved. " : "Saved. "}${lines.length ? "Openings and your morning matches now follow these; roles that cross a dealbreaker are set aside with the reason shown." : "No preferences are saved now."} Tell me any time if something changes.`,
          items: lines.map((line, index) => ({ id: `preference-${index}`, title: line.slice(0, line.indexOf(":")), subtitle: "", detail: line.slice(line.indexOf(":") + 2) })) } };
      })
      .addNode("query_records", async (state) => {
        status(state.snapshot.mode === "demo" ? "Filtering fictional sample records." : "Querying your authorized saved records.");
        const query = async () => queryDashboardSnapshot(state.snapshot, state.intent);
        return { result: state.snapshot.mode === "live" && dependencies.model?.invokeQuery ? await dependencies.model.invokeQuery(state.intent, query) : await query() };
      })
      .addEdge(START, "validate_request").addEdge("validate_request", "load_scope").addEdge("load_scope", "resolve_follow_up").addEdge("resolve_follow_up", "interpret")
      .addConditionalEdges("interpret", (state) => state.preferenceTurn ? "preferences" : state.intent.action === "campus_action" ? "campus_action" : state.intent.action === "candidate_matching"?"candidate_matching":state.intent.action === "intelligence"?"intelligence":state.intent.action === "cv" ? "resume" : state.snapshot.mode === "live" && state.intent.action === "combined_scout" ? "combined_scout" : state.snapshot.mode === "live" && state.intent.action === "scout" ? "scout" : state.snapshot.mode === "live" && state.intent.action === "job_search" ? "job_search" : "query_records", ["resume", "scout", "job_search", "combined_scout", "query_records","candidate_matching","intelligence", "campus_action", "preferences"])
      .addEdge("resume", END).addEdge("scout", END).addEdge("job_search", END).addEdge("combined_scout", END).addEdge("query_records", END)
      .addEdge("candidate_matching",END).addEdge("intelligence",END).addEdge("campus_action", END).addEdge("preferences", END)
      .compile();
    const output = await graph.invoke({ value }, { recursionLimit: 8 });
    return output.interpretedAs ? { ...output.result, followUp: { interpretedAs: output.interpretedAs } } : output.result;
  } };
}

async function readBoundedCommand(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length") ?? 0) > 12_000) throw new DashboardError("COMMAND_INVALID", "The command is too long. Use up to 2,000 characters.");
  const reader = request.body?.getReader();
  if (!reader) throw new DashboardError("COMMAND_INVALID", "Enter a command and try again.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > 12_000) {
        await reader.cancel();
        throw new DashboardError("COMMAND_INVALID", "The command is too long. Use up to 2,000 characters.");
      }
      raw += decoder.decode(next.value, { stream: true });
    }
    raw += decoder.decode();
    return JSON.parse(raw);
  } catch (error) {
    if (error instanceof DashboardError) throw error;
    throw new DashboardError("COMMAND_INVALID", "The command could not be read. Refresh the dashboard and retry.");
  } finally { reader.releaseLock(); }
}

/** The same bounded event contract is used for validation, authorization and execution failures. */
export function createDashboardCommandHandler(service: { run(value: unknown, status: ScoutProgress): Promise<DashboardCommandResult> }) {
  return async (request: Request): Promise<Response> => {
    let cancelled = false;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (event: string, data: unknown) => { if (!cancelled && !request.signal.aborted) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); };
        try {
          if (!isSameAppOrigin(request, { allowOriginlessSameOriginFetch: true })) throw new DashboardError("COMMAND_ORIGIN", "Open this dashboard in the app and retry the command.", 403);
          if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new DashboardError("COMMAND_INVALID", "Send a JSON command from the dashboard.");
          const body = await readBoundedCommand(request);
          const result = await service.run(body, (message, found) => {
            if (cancelled || request.signal.aborted) throw new DashboardError("COMMAND_CANCELLED", "The command was cancelled. Retry from the dashboard.");
            emit("status", { message, ...(found?.length ? { found: found.slice(0, 10) } : {}) });
          });
          emit("result", result);
        } catch (error) {
          if (error instanceof DashboardError || error instanceof CvGenerationError || error instanceof GithubApiError || error instanceof ScoutError || error instanceof JobsError) {
            // These domain classes contain deliberately public, actionable messages.
            emit("error", { message: error.message, code: error.code });
          } else {
            emit("error", { message: "The assistant could not complete the command. Check your connection or provider configuration and retry.", code: "COMMAND_UNAVAILABLE" });
          }
        } finally { emit("done", {}); if (!cancelled) controller.close(); }
      },
      cancel() { cancelled = true; },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "private, no-store, max-age=0", "x-accel-buffering": "no", "x-content-type-options": "nosniff", vary: "Cookie, Origin" } });
  };
}
