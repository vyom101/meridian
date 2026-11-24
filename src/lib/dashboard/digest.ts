import { sameAlumniCollege } from "../agents/scout/college";
import { assessJob, fitLabelText, setAsideSummary, type FitLabel } from "../preferences/evaluate";
import { hasPreferences } from "../preferences/schema";
import type { DashboardSnapshot } from "./types";
import { parseCompanyDecision } from "../company-pipeline/decisions";

/**
 * A proactive daily brief built only from the already-authorized snapshot (and,
 * for students, their own saved deadlines). Every item is a counted or recorded
 * fact with one next action; no model invents a metric, cause or person.
 */
export type DigestItem = {
  id: string;
  kind: "deadline" | "interview" | "assessment" | "follow_up" | "intro" | "role" | "set_aside" | "inbox" | "bottleneck" | "stale" | "lead" | "pipeline" | "offer";
  title: string; detail: string;
  /** One of: an in-app or contact link, or an assistant request (with an optional saved role). */
  href?: string; prompt?: string; jobId?: string;
};
export type DashboardDigest = { generatedAt: string; items: DigestItem[] };
export type StudentSchedule = { applicationId: string; deadlineAt: string | null; interviewAt: string | null };

const DAY = 86_400_000;
const MAX_ITEMS = 6;
const time = (value: string | null | undefined) => { const parsed = value ? Date.parse(value) : NaN; return Number.isFinite(parsed) ? parsed : null; };
const within = (value: number | null, start: number, end: number) => value !== null && value >= start && value <= end;
const day = (value: number) => new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(new Date(value));
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const applicationHref = (id: string) => `/dashboard/student/applications/${id}`;
const isPublicLink = (value: string | null | undefined) => !!value && /^(?:https:\/\/|mailto:)/i.test(value);

function studentDigest(snapshot: DashboardSnapshot, schedule: StudentSchedule[], now: number): DigestItem[] {
  const items: DigestItem[] = [];
  const mine = snapshot.applications.filter((row) => row.studentId === snapshot.viewer.id);
  const byId = new Map(mine.map((row) => [row.id, row]));
  // News from a recruiter comes first: their decision this week, with their note.
  const decided = new Set<string>();
  for (const application of mine) {
    const decision = parseCompanyDecision(application.reason, application.companyName, application.stage);
    const updated = time(application.updatedAt);
    if (!decision || updated === null || now - updated > 7 * DAY) continue;
    decided.add(application.id);
    const news = { offer_received: { kind: "offer", title: `Offer from ${application.companyName}` }, interview_scheduled: { kind: "interview", title: `${application.companyName} invited you to interview` }, oa_received: { kind: "assessment", title: `Assessment from ${application.companyName}` }, rejected: { kind: "follow_up", title: `${application.companyName} isn't moving forward` } }[application.stage as "offer_received" | "interview_scheduled" | "oa_received" | "rejected"];
    items.push({ id: `company:${application.id}`, kind: news.kind as DigestItem["kind"], title: news.title, detail: `${application.jobTitle}${decision.note ? ` · "${decision.note}"` : ""}. Updated by the company on ${day(updated)}.`, href: applicationHref(application.id) });
  }
  for (const entry of schedule) {
    const application = byId.get(entry.applicationId);
    if (!application) continue;
    const deadline = time(entry.deadlineAt);
    if (within(deadline, now, now + 7 * DAY) && ["saved", "applied"].includes(application.stage ?? "saved"))
      items.push({ id: `deadline:${application.id}`, kind: "deadline", title: `Deadline ${day(deadline!)} · ${application.companyName}`, detail: `${application.jobTitle} closes within a week by your saved deadline.`, href: applicationHref(application.id) });
    const interview = time(entry.interviewAt);
    if (within(interview, now, now + 7 * DAY))
      items.push({ id: `interview:${application.id}`, kind: "interview", title: `Interview ${day(interview!)} · ${application.companyName}`, detail: `Prepare for ${application.jobTitle}: review the job description and your tailored CV.`, href: applicationHref(application.id) });
  }
  const scheduledInterviews = new Set(items.filter((item) => item.kind === "interview").map((item) => item.id.split(":")[1]));
  for (const application of mine) {
    if (decided.has(application.id)) continue;
    if (application.stage === "oa_received")
      items.push({ id: `assessment:${application.id}`, kind: "assessment", title: `Assessment pending · ${application.companyName}`, detail: `${application.jobTitle} has an assessment recorded. Complete it before the invitation expires.`, href: applicationHref(application.id) });
    else if (application.stage === "interview_scheduled" && !scheduledInterviews.has(application.id))
      items.push({ id: `interview:${application.id}`, kind: "interview", title: `Interview stage · ${application.companyName}`, detail: `Add the interview time in the application so it appears here, and prepare for ${application.jobTitle}.`, href: applicationHref(application.id) });
  }
  // Warm introductions: an alumnus of the student's college at a company where an application has gone quiet.
  const alumni = snapshot.contacts.filter((contact) => contact.isAlumni && contact.alumniCollegeName && snapshot.viewer.collegeName && sameAlumniCollege(contact.alumniCollegeName, snapshot.viewer.collegeName));
  for (const application of mine) {
    const updated = time(application.updatedAt);
    if (application.stage !== "applied" || updated === null || now - updated < 14 * DAY) continue;
    const contact = alumni.find((row) => row.companyId && row.companyId === application.companyId);
    const days = Math.floor((now - updated) / DAY);
    if (contact) items.push({ id: `intro:${application.id}:${contact.id}`, kind: "intro", title: `Ask ${contact.fullName} about ${application.companyName}`, detail: `No update on ${application.jobTitle} for ${days} days. ${contact.fullName} (${contact.jobTitle}) is an alumnus of your college at ${application.companyName}.`, ...(isPublicLink(contact.email ? `mailto:${contact.email}` : contact.linkedinUrl) ? { href: contact.email ? `mailto:${contact.email}` : contact.linkedinUrl } : {}) });
    else items.push({ id: `follow_up:${application.id}`, kind: "follow_up", title: `Follow up · ${application.companyName}`, detail: `No update on ${application.jobTitle} for ${days} days. Look for an alumnus or recruiter who can help.`, prompt: `Find alumni from my college at ${application.companyName}` });
  }
  // Morning matches: a few roles, chosen around the student's own preferences,
  // each with why it fits and the first thing to check. Some mornings, none.
  const applied = new Set(mine.map((row) => row.jobId));
  const preferences = hasPreferences(snapshot.preferences) ? snapshot.preferences : null;
  const rank: Record<FitLabel, number> = { strong_fit: 0, fit: 1, stretch: 2 };
  const assessed = snapshot.jobs.filter((job) => !applied.has(job.id) && job.isOpen !== false && !job.needsRecheck && job.match && job.match.level !== "experienced" && job.match.eligibility !== "does_not_meet" && job.match.matchedSkills.length > 0)
    // The same posting can be saved from several sources; suggest each role once.
    .filter((job, index, list) => list.findIndex((other) => other.companyName.toLowerCase() === job.companyName.toLowerCase() && other.title.toLowerCase() === job.title.toLowerCase()) === index)
    .map((job) => ({ job, assessment: assessJob(job, preferences) }));
  const setAside = assessed.filter((row) => row.assessment.setAside.length);
  const picks = assessed.filter((row) => !row.assessment.setAside.length)
    .sort((a, b) => rank[a.assessment.label] - rank[b.assessment.label] || b.job.match!.fitScore - a.job.match!.fitScore || a.job.title.localeCompare(b.job.title))
    .slice(0, 3);
  for (const { job, assessment } of picks) {
    const why = assessment.fits[0] ?? `${plural(job.match!.matchedSkills.length, "skill")} with saved evidence`;
    const check = assessment.openQuestions[0];
    items.push({ id: `role:${job.id}`, kind: "role", title: `${fitLabelText[assessment.label]} · ${job.title}`, detail: `${job.companyName} · ${why}.${check ? ` Check: ${check}.` : ""}`, prompt: `Tailor my CV for ${job.title}`, jobId: job.id });
  }
  if (preferences && !picks.length && assessed.length) items.push({ id: "role:none", kind: "role", title: "No roles fit your preferences today", detail: "Nothing in the saved openings meets what you asked for. New openings are checked daily.", href: "#opportunities" });
  if (preferences && setAside.length) items.push({ id: "set_aside", kind: "set_aside", title: `Set aside ${plural(setAside.length, "role")} that cross${setAside.length === 1 ? "es" : ""} your dealbreakers`, detail: `${setAsideSummary(setAside.map((row) => row.assessment.setAside))}. See each reason under Find your next opening.`, href: "#opportunities" });
  const inbox = snapshot.activity.filter((row) => row.isAgent && within(time(row.createdAt), now - DAY, now));
  if (inbox.length) items.push({ id: "inbox", kind: "inbox", title: `${plural(inbox.length, "inbox update")} in the last day`, detail: inbox[0].detail, href: "#applications" });
  return items;
}

function tpoDigest(snapshot: DashboardSnapshot, now: number): DigestItem[] {
  const items: DigestItem[] = [];
  const waiting = new Map<string, number>();
  for (const row of snapshot.applications) if (row.stage === "oa_received") waiting.set(row.companyName, (waiting.get(row.companyName) ?? 0) + 1);
  for (const [company, count] of [...waiting].filter(([, count]) => count >= 3).sort((a, b) => b[1] - a[1]).slice(0, 2))
    items.push({ id: `bottleneck:${company}`, kind: "bottleneck", title: `${plural(count, "student")} at ${company}'s assessment`, detail: "A group is waiting at the same assessment. Consider a prep session or check with the company on timelines.", prompt: "Show students at the assessment stage" });
  const stale = snapshot.applications.filter((row) => ["applied", "oa_received", "interview_scheduled"].includes(row.stage ?? "") && (time(row.updatedAt) ?? now) <= now - 14 * DAY);
  if (stale.length) items.push({ id: "stale", kind: "stale", title: `${plural(stale.length, "application")} with no update for 14+ days`, detail: "Check these with students; an old stage does not mean the application failed.", href: "#students" });
  const offers = snapshot.applications.filter((row) => row.stage === "offer_received" && within(time(row.updatedAt), now - 7 * DAY, now));
  if (offers.length) items.push({ id: "offers", kind: "offer", title: `${plural(offers.length, "offer")} recorded this week`, detail: [...new Set(offers.map((row) => row.companyName))].slice(0, 3).join(", "), href: "#students" });
  const contacted = new Set(snapshot.outreach.map((row) => row.companyId));
  const leads = snapshot.contacts.filter((contact) => contact.isAlumni && ["vp", "cxo"].includes(contact.seniorityLevel ?? "") && contact.companyId && !contacted.has(contact.companyId)
    && contact.alumniCollegeName && sameAlumniCollege(contact.alumniCollegeName, snapshot.viewer.collegeName)).slice(0, 2);
  for (const contact of leads) items.push({ id: `lead:${contact.id}`, kind: "lead", title: `Uncontacted VP+ alumnus · ${contact.companyName}`, detail: `${contact.fullName}, ${contact.jobTitle}. ${contact.companyName} has no campus relationship recorded yet.`, ...(isPublicLink(contact.email ? `mailto:${contact.email}` : contact.linkedinUrl) ? { href: contact.email ? `mailto:${contact.email}` : contact.linkedinUrl } : {}) });
  return items;
}

function companyDigest(snapshot: DashboardSnapshot, now: number): DigestItem[] {
  const items: DigestItem[] = [];
  const recent = snapshot.applications.filter((row) => row.stage === "applied" && within(time(row.updatedAt), now - 7 * DAY, now));
  if (recent.length) items.push({ id: "new", kind: "pipeline", title: `${plural(recent.length, "new application")} this week`, detail: [...new Set(recent.map((row) => row.jobTitle))].slice(0, 3).join(", "), href: "#candidates" });
  // Candidates who applied over a week ago and still have no decision from the company.
  const waiting = snapshot.applications.filter((row) => row.stage === "applied" && (time(row.updatedAt) ?? now) <= now - 7 * DAY && time(row.updatedAt) !== null);
  if (waiting.length) items.push({ id: "waiting", kind: "follow_up", title: `${plural(waiting.length, "candidate")} waiting over a week for a decision`, detail: `${waiting.slice(0, 3).map((row) => `${row.studentName} (${row.jobTitle})`).join(", ")}${waiting.length > 3 ? ` and ${waiting.length - 3} more` : ""}. Send an assessment, invite to interview or let them know.`, href: "#candidates" });
  const interviews = snapshot.applications.filter((row) => row.stage === "interview_scheduled");
  if (interviews.length) items.push({ id: "interviews", kind: "interview", title: `${plural(interviews.length, "candidate")} at the interview stage`, detail: "Review their saved repositories before each conversation.", prompt: "Show interview stages" });
  // The company's own open postings that nobody has applied to yet.
  const applied = new Set(snapshot.applications.map((row) => row.jobId));
  for (const job of snapshot.jobs.filter((row) => row.source === "Company posting" && row.isOpen !== false && !applied.has(row.id)).slice(0, 2))
    items.push({ id: `no_applicants:${job.id}`, kind: "role", title: `No applicants yet · ${job.title}`, detail: "Share it with your campus contacts, or check its description and apply link.", href: "#roles" });
  for (const row of snapshot.outreach.filter((entry) => entry.stage === "contacted" || entry.stage === "jd_shared").slice(0, 2))
    items.push({ id: `pipeline:${row.id}`, kind: "pipeline", title: `Next step with ${row.collegeName}`, detail: row.stage === "contacted" ? "The college has been contacted. Share the job description to move forward." : "The job description is shared. Agree on drive dates next.", href: "#outreach" });
  return items;
}

export function buildDashboardDigest(snapshot: DashboardSnapshot, schedule: StudentSchedule[] = [], now = new Date()): DashboardDigest {
  const at = now.getTime();
  const items = snapshot.role === "student" ? studentDigest(snapshot, schedule, at) : snapshot.role === "tpo" ? tpoDigest(snapshot, at) : companyDigest(snapshot, at);
  return { generatedAt: now.toISOString(), items: [...new Map(items.map((item) => [item.id, item])).values()].slice(0, MAX_ITEMS) };
}
