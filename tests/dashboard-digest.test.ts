import { describe, expect, it } from "vitest";
import { buildDashboardDigest } from "../src/lib/dashboard/digest";
import type { DashboardApplication, DashboardContact, DashboardJob, DashboardSnapshot } from "../src/lib/dashboard/types";

const now = new Date("2026-11-18T06:00:00.000Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const ahead = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();
const viewer = { id: "s1", fullName: "Asha", collegeName: "St. Francis Institute of Technology", companyId: null };
const application = (id: string, patch: Partial<DashboardApplication>): DashboardApplication => ({ id, studentId: "s1", studentName: "Asha", collegeName: viewer.collegeName, jobId: `job-${id}`, jobTitle: "Backend Intern", companyId: "acme", companyName: "Acme", channel: "direct_off_campus", appliedVia: "direct_portal", stage: "applied", location: null, workPolicy: null, updatedAt: ago(1), reason: null, cv: null, ...patch });
const contact = (patch: Partial<DashboardContact>): DashboardContact => ({ id: "c1", companyId: "acme", companyName: "Acme", fullName: "Rohan Mehta", jobTitle: "VP Engineering", seniorityLevel: "vp", email: null, linkedinUrl: "https://www.linkedin.com/in/rohan", location: "Mumbai", isAlumni: true, alumniCollegeName: "SFIT", ...patch });
const job = (id: string, fitScore: number, patch: Partial<DashboardJob> = {}): DashboardJob => ({ id, title: `Role ${id}`, companyId: "beta", companyName: "Beta", domain: null, location: null, workPolicy: null, channel: "direct_off_campus", keywords: [], description: "", isOpen: true,
  match: { level: "internship", fitScore, eligibility: "meets_checked", checks: [], matchedSkills: [{ skill: "React", sources: [] }], missingSkills: ["Go"], warnings: [] }, ...patch });
const snapshot = (patch: Partial<DashboardSnapshot>): DashboardSnapshot => ({ role: "student", mode: "live", viewer, applications: [], jobs: [], students: [], companies: [], contacts: [], outreach: [], activity: [], ...patch });

describe("student daily brief", () => {
  it("orders deadlines and interviews first, then assessments, warm intros and good-fit roles", () => {
    const digest = buildDashboardDigest(snapshot({
      applications: [application("a", { stage: "saved" }), application("b", { stage: "oa_received", companyName: "Gamma", companyId: "gamma" }), application("c", { stage: "applied", updatedAt: ago(20) })],
      contacts: [contact({})],
      jobs: [job("low", 0.2), job("high", 0.9), job("job-a", 1)],
    }), [{ applicationId: "a", deadlineAt: ahead(3), interviewAt: null }, { applicationId: "b", deadlineAt: null, interviewAt: ahead(30) }], now);
    expect(digest.items.map((item) => item.kind)).toEqual(["deadline", "assessment", "intro", "role", "role"]);
    expect(digest.items[2]).toMatchObject({ title: "Ask Rohan Mehta about Acme", href: "https://www.linkedin.com/in/rohan" });
    expect(digest.items[2].detail).toContain("20 days");
    // Already-applied roles are not suggested; best fit first.
    expect(digest.items.filter((item) => item.kind === "role").map((item) => item.jobId)).toEqual(["high", "low"]);
    expect(digest.items[3]).toMatchObject({ prompt: "Tailor my CV for Role high" });
  });

  it("leads with a company's decision from this week, with the recruiter's note", () => {
    const digest = buildDashboardDigest(snapshot({ applications: [
      application("offer", { stage: "offer_received", reason: "Acme made you an offer. Note: Welcome aboard!", updatedAt: ago(2) }),
      application("old", { stage: "interview_scheduled", companyName: "Beta", reason: "Beta invited you to interview.", updatedAt: ago(9) }),
      application("self", { stage: "oa_received", companyName: "Gamma", reason: "Updated by you: oa received.", updatedAt: ago(1) }),
    ] }), [], now);
    expect(digest.items[0]).toMatchObject({ kind: "offer", title: "Offer from Acme", href: "/dashboard/student/applications/offer" });
    expect(digest.items[0].detail).toContain('"Welcome aboard!"');
    // Older company news and the student's own updates stay ordinary reminders.
    expect(digest.items.map((item) => item.title)).toContain("Interview stage · Beta");
    expect(digest.items.map((item) => item.title)).toContain("Assessment pending · Gamma");
  });

  it("suggests an alumni search when a quiet application has no known alumnus", () => {
    const digest = buildDashboardDigest(snapshot({ applications: [application("c", { updatedAt: ago(15) })], contacts: [contact({ alumniCollegeName: "Another College" })] }), [], now);
    expect(digest.items).toEqual([expect.objectContaining({ kind: "follow_up", prompt: "Find alumni from my college at Acme" })]);
  });

  it("never suggests ineligible, experienced or closed roles, and ignores past deadlines", () => {
    const digest = buildDashboardDigest(snapshot({
      applications: [application("a", { stage: "saved" })],
      jobs: [job("closed", 1, { isOpen: false }), job("senior", 1, { match: { ...job("x", 1).match!, level: "experienced" } }), job("no", 1, { match: { ...job("x", 1).match!, eligibility: "does_not_meet" } })],
    }), [{ applicationId: "a", deadlineAt: ago(1), interviewAt: null }], now);
    expect(digest.items).toEqual([]);
  });

  it("suggests a role saved from several sources only once", () => {
    const digest = buildDashboardDigest(snapshot({ jobs: [job("a", 0.9, { title: "Support Specialist" }), job("b", 0.8, { title: "support specialist" }), job("c", 0.5)] }), [], now);
    expect(digest.items.map((item) => item.jobId)).toEqual(["a", "c"]);
  });

  it("caps the brief at six items", () => {
    const applications = Array.from({ length: 9 }, (_, index) => application(String(index), { stage: "oa_received" }));
    expect(buildDashboardDigest(snapshot({ applications }), [], now).items).toHaveLength(6);
  });
});

describe("placement and company briefs", () => {
  it("flags assessment bottlenecks, stale progress, weekly offers and uncontacted VP+ alumni for a TPO", () => {
    const applications = [
      ...["1", "2", "3"].map((id) => application(id, { stage: "oa_received", studentId: id })),
      application("4", { stage: "applied", updatedAt: ago(30) }),
      application("5", { stage: "offer_received", companyName: "Delta", updatedAt: ago(2) }),
    ];
    const digest = buildDashboardDigest(snapshot({ role: "tpo", applications, contacts: [contact({}), contact({ id: "c2", companyId: "known", companyName: "Known" })], outreach: [{ id: "o", collegeName: viewer.collegeName, companyId: "known", companyName: "Known", contactName: null, tpoName: null, stage: "contacted", notes: null }] }), [], now);
    expect(digest.items.map((item) => item.kind)).toEqual(["bottleneck", "stale", "offer", "lead"]);
    expect(digest.items[0].title).toBe("3 students at Acme's assessment");
    expect(digest.items[3].title).toContain("Acme");
  });

  it("summarises new applications, interviews and campus next steps for a company", () => {
    const digest = buildDashboardDigest(snapshot({ role: "company", applications: [application("1", {}), application("2", { stage: "interview_scheduled" })],
      outreach: [{ id: "o", collegeName: "SFIT", companyId: "acme", companyName: "Acme", contactName: null, tpoName: null, stage: "jd_shared", notes: null }] }), [], now);
    expect(digest.items.map((item) => item.title)).toEqual(["1 new application this week", "1 candidate at the interview stage", "Next step with SFIT"]);
  });

  it("flags candidates waiting over a week and open postings nobody has applied to", () => {
    const digest = buildDashboardDigest(snapshot({ role: "company",
      applications: [application("w1", { updatedAt: ago(9), studentName: "Ravi" }), application("w2", { updatedAt: ago(12), studentName: "Meera", jobTitle: "Data Intern" }), application("fresh", {})],
      jobs: [job("job-w1", 1, { title: "Backend Intern", source: "Company posting" }), job("lonely", 1, { title: "Design Intern", source: "Company posting" }), job("closed", 1, { title: "Old Role", source: "Company posting", isOpen: false }), job("feed", 1, { title: "Feed Role", source: "Jooble" })],
    }), [], now);
    expect(digest.items.map((item) => item.title)).toEqual(["1 new application this week", "2 candidates waiting over a week for a decision", "No applicants yet · Design Intern"]);
    expect(digest.items[1].detail).toContain("Ravi (Backend Intern), Meera (Data Intern)");
  });
});
