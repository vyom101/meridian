import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, exists, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { buildDashboardSnapshot, DashboardError, submittedApplicationStages } from "./read-model";
import type { DashboardSession } from "./session";
import type { DashboardRole } from "./types";
import { catalogPublicJobWhere, isEmployerSource, isPublicJobInCatalog, isPublicJobOpen, openPublicJobWhere } from "../jobs/availability";
import { rankJobs } from "../matching/engine";
import { githubEvidenceSchema, staticProfileSchema } from "../agents/cv-generator/schemas";
import { repositorySummaryProjection } from "../github/summary";
import { companyJobScope } from "../jobs/company-scope";
import { buildDashboardDigest, type StudentSchedule } from "./digest";
import { createPreferencesStore } from "../preferences/store";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
const { users, applications, jobs, companies, contactsAndAlumni, collegeCompanyOutreach, gmailReceipts, accountAccess, jobSources, campusDrives, applicationWorkspaces } = schema;
const sourceLabels: Record<string, string> = { company: "Company posting", jooble: "Jooble", serpapi: "Google Jobs via SerpApi", ashby: "Ashby", greenhouse: "Greenhouse", manual: "Added by you" };

/** Live queries enforce tenant scope in SQL, before any private records are loaded. */
export function createDashboardStore(db: Database) {
  return { async load(session: DashboardSession, role: DashboardRole) {
    z.uuid().parse(session.userId);
    const [actor] = await db.select({ id: users.id, fullName: users.fullName, role: users.role, collegeName: users.collegeName }).from(users).where(eq(users.id, session.userId)).limit(1);
    const savedRole = actor?.role === "company_rep" ? "company" : actor?.role;
    if (!actor || savedRole !== role) throw new DashboardError("DASHBOARD_FORBIDDEN", "This dashboard does not match your saved account. Open your assigned dashboard.", 403);
    let companyId: string | null = null;
    let companyDomain: string | null = null;
    if (role === "company") {
      if (!session.companyId || !z.uuid().safeParse(session.companyId).success) throw new DashboardError("COMPANY_GRANT_REQUIRED", "Your account needs a verified company membership. Ask your administrator to complete sign-in setup.", 403);
      const [company] = await db.select({ id: companies.id, domain: companies.domain }).from(companies).where(eq(companies.id, session.companyId)).limit(1);
      if (!company) throw new DashboardError("COMPANY_GRANT_REQUIRED", "Your verified company is unavailable. Ask your administrator to check your membership.", 403);
      companyId = company.id;
      companyDomain = company.domain;
    }
    const companyJobAllowed = role === "company" ? companyJobScope(db, companyId!, companyDomain) : undefined;
    const collegeConsent = exists(db.select({ id: accountAccess.userId }).from(accountAccess).where(and(eq(accountAccess.userId, users.id), eq(accountAccess.collegeSharing, true), eq(accountAccess.disabled, false))));
    const studentScope = role === "student" ? eq(users.id, actor.id) : role === "tpo" ? and(eq(users.collegeName, actor.collegeName), collegeConsent) : exists(db.select({ id: applications.id }).from(applications).innerJoin(jobs, eq(applications.jobId, jobs.id)).where(and(eq(applications.studentId, users.id), eq(jobs.companyId, companyId!), companyJobAllowed, inArray(applications.stage, submittedApplicationStages))));
    const applicationScope = role === "student" ? eq(applications.studentId, actor.id) : role === "tpo" ? and(eq(users.collegeName, actor.collegeName), eq(users.role, "student"), collegeConsent) : and(eq(jobs.companyId, companyId!), companyJobAllowed, inArray(applications.stage, submittedApplicationStages));
    const outreachScope = role === "tpo" ? eq(collegeCompanyOutreach.collegeName, actor.collegeName) : eq(collegeCompanyOutreach.companyId, companyId!);
    const publicPosting = exists(db.select({ id: jobSources.id }).from(jobSources).where(and(eq(jobSources.jobId, jobs.id), ne(jobSources.provider, "manual"))));
    // Operational campus jobs do not have public-feed rows. Their owners can
    // read them before the first application, including employer-supplied JDs.
    const managedCampus = role === "student" ? sql<boolean>`false` : exists(db.select({ id: campusDrives.id }).from(campusDrives).where(and(
      eq(campusDrives.jobId, jobs.id), role === "tpo" ? eq(campusDrives.collegeName, actor.collegeName) : eq(jobs.companyId, companyId!),
    )));
    const sharedDescription = sql<boolean>`(${publicPosting} or ${managedCampus})`;
    const openPublicPosting = role === "student" ? catalogPublicJobWhere(db, jobs.id) : openPublicJobWhere(db, jobs.id);
    const relatedApplication = exists(db.select({ id: applications.id }).from(applications).innerJoin(users, eq(applications.studentId, users.id)).where(and(
      eq(applications.jobId, jobs.id), eq(users.role, "student"),
      role === "student" ? eq(applications.studentId, actor.id) : role === "tpo" ? and(eq(users.collegeName, actor.collegeName), collegeConsent) : inArray(applications.stage, submittedApplicationStages),
    )));
    const managedCompanyPosting = role === "company" ? exists(db.select({ id: jobSources.id }).from(jobSources).where(and(eq(jobSources.jobId, jobs.id), eq(jobSources.provider, "company"), eq(jobSources.board, companyId!)))) : sql<boolean>`false`;
    const jobScope = and(role === "company" ? eq(jobs.companyId, companyId!) : undefined, companyJobAllowed, or(openPublicPosting, relatedApplication, managedCampus, managedCompanyPosting));
    // Deadlines and preferences don't depend on the main rows, so they load in the same round trip.
    const scheduleRows = role === "student" ? db.select({ applicationId: applicationWorkspaces.applicationId, deadlineAt: applicationWorkspaces.deadlineAt, interviewAt: applicationWorkspaces.interviewAt })
      .from(applicationWorkspaces).innerJoin(applications, eq(applications.id, applicationWorkspaces.applicationId))
      .where(and(eq(applications.studentId, actor.id), or(isNotNull(applicationWorkspaces.deadlineAt), isNotNull(applicationWorkspaces.interviewAt)))) : Promise.resolve([]);
    // Preferences are optional: a missing table or row must never block the dashboard.
    const savedPreferences = role === "student" ? createPreferencesStore(db).read(actor.id).catch(() => undefined) : Promise.resolve(undefined);
    const [studentRows, applicationRows, jobRows, companyRows, contactRows, outreachRows, tpoRows, notifications, scheduled, preferences] = await Promise.all([
      db.select({ id: users.id, role: users.role, fullName: users.fullName, collegeName: users.collegeName, email: sql<string>`''`, graduationYear: users.graduationYear, cgpa: users.cgpa, githubUsername: users.githubUsername,
        staticProfileJson: role === "student" ? users.staticProfileJson : sql<schema.StaticProfile>`jsonb_build_object('skills', coalesce(${users.staticProfileJson}->'skills', '[]'::jsonb))`,
        githubCachedReposJson: role==="student"?users.githubCachedReposJson:repositorySummaryProjection(users.githubCachedReposJson),
      }).from(users).where(and(eq(users.role, "student"), studentScope)).orderBy(asc(users.fullName)),
      db.select({ id: applications.id, studentId: applications.studentId, jobId: applications.jobId, appliedVia: applications.appliedVia, stage: applications.stage, updatedAt: applications.updatedAt,
        tailoredCvJson: role === "student" ? applications.tailoredCvJson : sql<schema.TailoredCv | null>`null::jsonb`,
        lastStageUpdateReason: role === "student" ? applications.lastStageUpdateReason : sql<string | null>`null::text`,
      }).from(applications).innerJoin(users, eq(applications.studentId, users.id)).leftJoin(jobs, eq(applications.jobId, jobs.id)).where(applicationScope).orderBy(asc(applications.id)),
      db.select({ id: jobs.id, companyId: jobs.companyId, title: jobs.title,
        canMatchCandidates: sharedDescription,
        jdRawText: role === "student" ? jobs.jdRawText : sql<string>`case when ${sharedDescription} then ${jobs.jdRawText} else 'This description was added privately by the applicant.' end`,
        extractedAtsKeywords: jobs.extractedAtsKeywords, channel: jobs.channel, location: jobs.location, workPolicy: jobs.workPolicy,
      }).from(jobs).where(jobScope).orderBy(asc(jobs.id)),
      db.select({ id: companies.id, name: companies.name, domain: companies.domain, headcountRange: companies.headcountRange, hqLocation: companies.hqLocation, workPolicy: companies.workPolicy, industryTags: companies.industryTags }).from(companies).orderBy(asc(companies.name)),
      db.select({ id: contactsAndAlumni.id, companyId: contactsAndAlumni.companyId, fullName: contactsAndAlumni.fullName, jobTitle: contactsAndAlumni.jobTitle, seniorityLevel: contactsAndAlumni.seniorityLevel, email: contactsAndAlumni.email, linkedinUrl: contactsAndAlumni.linkedinUrl, location: contactsAndAlumni.location, isAlumni: contactsAndAlumni.isAlumni, alumniCollegeName: contactsAndAlumni.alumniCollegeName }).from(contactsAndAlumni).orderBy(asc(contactsAndAlumni.fullName)),
      role === "student" ? Promise.resolve([]) : db.select({ id: collegeCompanyOutreach.id, collegeName: collegeCompanyOutreach.collegeName, companyId: collegeCompanyOutreach.companyId, primaryContactId: collegeCompanyOutreach.primaryContactId, tpoStage: collegeCompanyOutreach.tpoStage, notes: collegeCompanyOutreach.notes }).from(collegeCompanyOutreach).where(outreachScope).orderBy(asc(collegeCompanyOutreach.id)),
      role === "company" ? db.select({ id: users.id, role: users.role, fullName: users.fullName, collegeName: users.collegeName, email: sql<string>`''` }).from(users).where(and(eq(users.role, "tpo"), exists(db.select({ id: collegeCompanyOutreach.id }).from(collegeCompanyOutreach).where(and(eq(collegeCompanyOutreach.collegeName, users.collegeName), eq(collegeCompanyOutreach.companyId, companyId!)))))) : Promise.resolve([]),
      role === "student" ? db.select({ id: gmailReceipts.messageId, notification: gmailReceipts.notification, createdAt: gmailReceipts.createdAt }).from(gmailReceipts).where(and(eq(gmailReceipts.studentId, actor.id), isNotNull(gmailReceipts.notification))).orderBy(desc(gmailReceipts.createdAt)).limit(20) : Promise.resolve([]),
      scheduleRows, savedPreferences,
    ]);
    // Sources are read only for authorized jobs, without multiplying one posting by its aliases.
    const sources = jobRows.length ? await db.select().from(jobSources).where(and(
      inArray(jobSources.jobId, jobRows.map((job) => job.id)),
      or(ne(jobSources.provider, "manual"), role === "student" ? and(eq(jobSources.provider, "manual"), eq(jobSources.board, actor.id)) : undefined),
    )).orderBy(desc(jobSources.isOpen), desc(jobSources.lastVerifiedAt), asc(jobSources.provider)) : [];
    const snapshot = buildDashboardSnapshot(role, "live", { id: actor.id, fullName: actor.fullName, collegeName: actor.collegeName, companyId }, {
      users: [...studentRows, ...tpoRows, ...(role === "tpo" ? [{ ...actor, email: "" }] : [])], applications: applicationRows, jobs: jobRows, companies: companyRows, contacts: contactRows, outreach: outreachRows,
      notifications: notifications.flatMap((row) => row.notification ? [{ id: row.id, notification: row.notification, createdAt: row.createdAt }] : []),
    });
    snapshot.jobs = snapshot.jobs.map((job) => {
      const provenance = sources.filter((row) => row.jobId === job.id);
      const source = provenance.find((row) => row.provider === "company") ?? provenance.find(isEmployerSource) ?? provenance[0];
      const canMatchCandidates=jobRows.find((row)=>row.id===job.id)?.canMatchCandidates===true;
      if (!source) return {...job,canMatchCandidates};
      const isOpen = source.provider === "manual" ? source.isOpen : isPublicJobOpen(provenance);
      return { ...job, canMatchCandidates, applyUrl: source.applyUrl, sourceUrl: source.sourceUrl, source: sourceLabels[source.provider] ?? "Public job feed", lastVerifiedAt: source.lastVerifiedAt.toISOString(), isOpen,
        needsRecheck: !isOpen && source.provider !== "manual" && isPublicJobInCatalog(provenance) };
    });
    if (role === "student") {
      const saved = studentRows.find((student) => student.id === actor.id);
      const profile = staticProfileSchema.safeParse(saved?.staticProfileJson);
      const cached = z.array(githubEvidenceSchema).max(12).safeParse(saved?.githubCachedReposJson);
      const repositories = cached.success && saved?.githubUsername ? cached.data.filter((repository) => {
        try { return new URL(repository.html_url).pathname.split("/")[1]?.toLowerCase() === saved.githubUsername!.toLowerCase(); }
        catch { return false; }
      }) : [];
      // Decorate every authorized role here; historical applications remain visible regardless of fit.
      snapshot.jobs = rankJobs(snapshot.jobs, { graduationYear: saved?.graduationYear ?? null, profile: profile.success ? profile.data : null, repositories }, { level: "all", showIneligible: true });
    }
    // The student's own saved deadlines and interview times feed the daily brief.
    const schedule: StudentSchedule[] = scheduled
      .map((row) => ({ applicationId: row.applicationId, deadlineAt: row.deadlineAt?.toISOString() ?? null, interviewAt: row.interviewAt?.toISOString() ?? null }));
    if (role === "student") snapshot.preferences = preferences;
    snapshot.digest = buildDashboardDigest(snapshot, schedule);
    // Any successful reload can reflect access or drive criteria absent from the displayed rows.
    snapshot.revision = randomUUID();
    return snapshot;
  } };
}
