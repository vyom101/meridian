import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { accountAccess } from "../../db/schema/account-access";
import { jobSources } from "../../db/schema/job-sources";
import { campusDrives } from "../../db/schema/campus";
import { campusEligibility } from "../campus/eligibility";
import { containsTerm, validateGroundedResume, validateKeywords } from "../agents/cv-generator/grounding";
import { githubEvidenceSchema, staticProfileSchema } from "../agents/cv-generator/schemas";
import { DashboardError } from "../dashboard/read-model";
import { canonicalTechnology, knownTechnologyNames } from "../github/evidence";
import { isPublicJobOpen } from "../jobs/availability";
import { ensureApplicationWorkspace, appendStageEvent } from "../application-workspace/history";
import { saveReviewedResumeVersion } from "../application-workspace/store";
import { reviewResumeDraft } from "../resumes/review";
import {
  applicationCreateSchema, applicationCvSchema, applicationPatchSchema, applicationStageSchema, profileWriteSchema,
  type ApplicationCreate, type ApplicationResult, type WorkspaceActor, type WorkspaceProfile,
} from "./schemas";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
const { users, companies, jobs, applications } = schema;
const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const missingApplication = () => new DashboardError("APPLICATION_NOT_FOUND", "This application is unavailable for your account.", 404);

function actorId(actor: WorkspaceActor) {
  if (actor.role !== "student") throw new DashboardError("WORKSPACE_FORBIDDEN", "This action requires a student account.", 403);
  return z.uuid().parse(actor.userId);
}

async function readStudent(tx: Transaction, actor: WorkspaceActor) {
  const id = actorId(actor);
  const [row] = await tx.select({ user: users, access: accountAccess }).from(users)
    .innerJoin(accountAccess, eq(accountAccess.userId, users.id))
    .where(and(eq(users.id, id), eq(users.role, "student"), eq(accountAccess.disabled, false))).for("update");
  if (!row) throw new DashboardError("WORKSPACE_FORBIDDEN", "This student account is unavailable. Sign in again.", 403);
  return row;
}

function projectProfile(row: Awaited<ReturnType<typeof readStudent>>): WorkspaceProfile {
  const user = row.user;
  return {
    fullName: user.fullName, collegeName: user.collegeName, graduationYear: user.graduationYear,
    cgpa: user.cgpa === null ? null : Number(user.cgpa), githubUsername: user.githubUsername, linkedinUrl: user.linkedinUrl,
    skills: user.staticProfileJson?.skills ?? [], education: user.staticProfileJson?.education ?? [],
    past_experience: user.staticProfileJson?.past_experience ?? [], certificates: user.staticProfileJson?.certificates ?? [],
    collegeSharing: row.access.collegeSharing,
  };
}

async function saveApplication(tx: Transaction, studentId: string, job: typeof jobs.$inferSelect, input: Pick<ApplicationCreate, "stage" | "appliedVia">): Promise<ApplicationResult> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`workspace:application:${studentId}:${job.id}`}, 0))`);
  const [existing] = await tx.select().from(applications)
    .where(and(eq(applications.studentId, studentId), eq(applications.jobId, job.id)))
    .orderBy(applications.updatedAt, applications.id).limit(1).for("update");
  if (existing) {
    await ensureApplicationWorkspace(tx, studentId, existing.id, "first_workspace_open");
    if (existing.stage === "saved" && input.stage === "applied") {
      const occurredAt = new Date();
      await tx.update(applications).set({ stage: "applied", appliedVia: input.appliedVia ?? existing.appliedVia ?? (job.channel === "on_campus_tpo" ? "college_tpo" : "direct_portal"),
        lastStageUpdateReason: "Updated by you: application marked as submitted.", updatedAt: new Date() })
        .where(and(eq(applications.id, existing.id), eq(applications.studentId, studentId)));
      await appendStageEvent(tx, { applicationId: existing.id, fromStage: "saved", toStage: "applied", source: "student", reason: "Updated by you: application marked as submitted.", occurredAt });
      return { applicationId: existing.id, jobId: job.id, stage: "applied" };
    }
    return { applicationId: existing.id, jobId: job.id, stage: applicationStageSchema.parse(existing.stage ?? "saved") };
  }
  const applicationId = randomUUID();
  await tx.insert(applications).values({ id: applicationId, studentId, jobId: job.id, stage: input.stage,
    appliedVia: input.appliedVia ?? (job.channel === "on_campus_tpo" ? "college_tpo" : "direct_portal"),
    lastStageUpdateReason: input.stage === "applied" ? "Updated by you: application marked as submitted." : "Updated by you: role saved for later.", updatedAt: new Date() });
  await ensureApplicationWorkspace(tx, studentId, applicationId, "application_saved");
  return { applicationId, jobId: job.id, stage: input.stage };
}

export function createWorkspaceStore(db: Database) {
  return {
    async readProfile(actor: WorkspaceActor) {
      actorId(actor);
      return db.transaction(async (tx) => {
        const profile = projectProfile(await readStudent(tx, actor));
        // Official names of colleges with an active placement officer, so a student
        // can pick the exact spelling their officer sees.
        const colleges = await tx.selectDistinct({ name: users.collegeName }).from(users)
          .innerJoin(accountAccess, eq(accountAccess.userId, users.id))
          .where(and(eq(users.role, "tpo"), eq(accountAccess.disabled, false))).orderBy(users.collegeName).limit(200);
        return { profile, knownColleges: colleges.map((row) => row.name).filter((name) => name.trim()) };
      });
    },
    async writeProfile(actor: WorkspaceActor, value: unknown) {
      actorId(actor);
      const { profile } = profileWriteSchema.parse(value);
      return db.transaction(async (tx) => {
        const existing = await readStudent(tx, actor);
        const staticProfile = staticProfileSchema.parse({ skills: profile.skills, education: profile.education, past_experience: profile.past_experience, certificates: profile.certificates });
        const githubChanged = (existing.user.githubUsername ?? "").toLowerCase() !== (profile.githubUsername ?? "").toLowerCase();
        await tx.update(users).set({ fullName: profile.fullName, collegeName: profile.collegeName, graduationYear: profile.graduationYear,
          cgpa: profile.cgpa === null ? null : profile.cgpa.toFixed(2), githubUsername: profile.githubUsername,
          linkedinUrl: profile.linkedinUrl, staticProfileJson: staticProfile, profileEmbedding: null,
          ...(githubChanged ? { githubCachedReposJson: null } : {}) })
          .where(and(eq(users.id, actor.userId), eq(users.role, "student")));
        const changed = await tx.update(accountAccess).set({ profileComplete: true, collegeSharing: profile.collegeSharing })
          .where(and(eq(accountAccess.userId, actor.userId), eq(accountAccess.disabled, false))).returning({ userId: accountAccess.userId });
        if (changed.length !== 1) throw new DashboardError("WORKSPACE_FORBIDDEN", "This account is no longer available.", 403);
        return { profile };
      });
    },
    async createApplication(actor: WorkspaceActor, value: unknown): Promise<ApplicationResult> {
      actorId(actor);
      const input = applicationCreateSchema.parse(value);
      return db.transaction(async (tx) => {
        const student = await readStudent(tx, actor);
        if ("jobId" in input) {
          const [job] = await tx.select().from(jobs).where(eq(jobs.id, input.jobId)).limit(1).for("share");
          if (!job) throw new DashboardError("JOB_NOT_FOUND", "This saved role is unavailable.", 404);
          const [owned] = await tx.select({ id: applications.id, stage: applications.stage }).from(applications).where(and(eq(applications.studentId, actor.userId), eq(applications.jobId, job.id))).limit(1);
          if (job.channel === "on_campus_tpo") {
            const [drive] = await tx.select().from(campusDrives).where(and(eq(campusDrives.jobId, job.id), eq(campusDrives.collegeName, student.user.collegeName))).limit(1).for("share");
            if (!drive) throw new DashboardError("JOB_NOT_FOUND", "This campus drive is unavailable for your college.", 404);
            // An identical save never regresses or duplicates an existing record.
            // Starting or submitting a saved application still checks current rules.
            if (!owned || (owned.stage === "saved" && input.stage === "applied")) {
              const eligibility = campusEligibility(drive, student.user);
              if (!eligibility.eligible) throw new DashboardError("CAMPUS_INELIGIBLE", eligibility.reasons.join(" "), 409);
            }
            return saveApplication(tx, actor.userId, job, { ...input, appliedVia: "college_tpo" });
          }
          const sources = await tx.select().from(jobSources).where(eq(jobSources.jobId, job.id)).for("share");
          const publicSources = sources.filter((source) => source.provider !== "manual");
          // Private pasted descriptions may only be reused by the student who saved them.
          if (!publicSources.length && !owned) throw new DashboardError("JOB_NOT_FOUND", "This role is unavailable for your account.", 404);
          if (publicSources.length && !owned && !isPublicJobOpen(publicSources)) throw new DashboardError("JOB_CLOSED", "This role is closed or needs a fresh source check. Search again or choose another opening.", 409);
          return saveApplication(tx, actor.userId, job, input);
        }
        const companyKey = input.companyDomain ?? `${actor.userId}:${normalize(input.companyName)}`;
        // The lock fences all company lookups and inserts for this canonical identity.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`workspace:company:${companyKey}`}, 0))`);
        let [company] = await tx.select().from(companies).where(input.companyDomain ? eq(companies.domain, input.companyDomain)
          : and(isNull(companies.domain), eq(companies.discoveredByUserId, actor.userId), sql`lower(trim(${companies.name})) = ${input.companyName.toLowerCase()}`)).limit(1);
        if (!company) {
          const inserted = await tx.insert(companies).values({ id: randomUUID(), name: input.companyName, domain: input.companyDomain ?? null,
            discoveredByUserId: actor.userId, workPolicy: "unknown" }).onConflictDoNothing({ target: companies.domain }).returning();
          company = inserted[0];
          if (!company && input.companyDomain) [company] = await tx.select().from(companies).where(eq(companies.domain, input.companyDomain)).limit(1);
          if (!company) throw new DashboardError("WORKSPACE_UNAVAILABLE", "The employer could not be saved. Please retry.", 503);
        }
        const digest = createHash("sha256").update(JSON.stringify([actor.userId, company.id, input.title, input.description, input.location ?? null, input.workPolicy ?? null, input.sourceUrl ?? null])).digest("hex");
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`workspace:manual:${digest}`}, 0))`);
        const [existing] = await tx.select({ job: jobs }).from(applications).innerJoin(jobs, eq(applications.jobId, jobs.id))
          .leftJoin(jobSources, and(eq(jobSources.jobId, jobs.id), eq(jobSources.provider, "manual"), eq(jobSources.board, actor.userId)))
          .where(and(eq(applications.studentId, actor.userId), eq(jobs.companyId, company.id), eq(jobs.title, input.title), eq(jobs.jdRawText, input.description),
            input.location ? eq(jobs.location, input.location) : isNull(jobs.location), input.workPolicy ? eq(jobs.workPolicy, input.workPolicy) : isNull(jobs.workPolicy),
            input.sourceUrl ? eq(jobSources.sourceUrl, input.sourceUrl) : isNull(jobSources.id))).limit(1);
        if (existing) return saveApplication(tx, actor.userId, existing.job, input);
        const [job] = await tx.insert(jobs).values({ id: randomUUID(), companyId: company.id, title: input.title, jdRawText: input.description,
          channel: "direct_off_campus", location: input.location ?? null, workPolicy: input.workPolicy ?? null }).returning();
        if (input.sourceUrl) await tx.insert(jobSources).values({ jobId: job.id, provider: "manual", board: actor.userId, externalId: job.id,
          sourceUrl: input.sourceUrl, applyUrl: input.sourceUrl, companyDomain: input.companyDomain ?? null, isOpen: true });
        return saveApplication(tx, actor.userId, job, input);
      });
    },
    async updateApplication(actor: WorkspaceActor, applicationId: string, value: unknown): Promise<ApplicationResult> {
      actorId(actor); z.uuid().parse(applicationId);
      const input = applicationPatchSchema.parse(value);
      return db.transaction(async (tx) => {
        const student = await readStudent(tx, actor);
        const { application: previous, job } = await ensureApplicationWorkspace(tx, actor.userId, applicationId, "first_workspace_open");
        if (job.channel === "on_campus_tpo" && (previous.stage === "saved" || previous.stage === null) && input.stage !== "saved") {
          const [drive] = await tx.select().from(campusDrives).where(and(eq(campusDrives.jobId, job.id), eq(campusDrives.collegeName, student.user.collegeName))).limit(1).for("share");
          if (!drive) throw new DashboardError("JOB_NOT_FOUND", "This campus drive is unavailable for your college.", 404);
          const eligibility = campusEligibility(drive, student.user);
          if (!eligibility.eligible) throw new DashboardError("CAMPUS_INELIGIBLE", eligibility.reasons.join(" "), 409);
        }
        const occurredAt = new Date();
        const [updated] = await tx.update(applications).set({ stage: input.stage, ...(job.channel === "on_campus_tpo" ? { appliedVia: "college_tpo" as const } : input.appliedVia ? { appliedVia: input.appliedVia } : {}),
          lastStageUpdateReason: `Updated by you: ${input.stage.replaceAll("_", " ")}.`, updatedAt: new Date() })
          .where(and(eq(applications.id, applicationId), eq(applications.studentId, actor.userId))).returning({ applicationId: applications.id, jobId: applications.jobId, stage: applications.stage });
        if (!updated?.jobId) throw missingApplication();
        await appendStageEvent(tx, { applicationId, fromStage: previous.stage ?? "saved", toStage: input.stage, source: "student", reason: `Updated by you: ${input.stage.replaceAll("_", " ")}.`, occurredAt });
        return { applicationId: updated.applicationId, jobId: updated.jobId, stage: applicationStageSchema.parse(updated.stage) };
      });
    },
    async saveApplicationCv(actor: WorkspaceActor, applicationId: string, value: unknown): Promise<ApplicationResult> {
      actorId(actor); z.uuid().parse(applicationId);
      return db.transaction(async (tx) => {
        const student = await readStudent(tx, actor);
        const owned = await ensureApplicationWorkspace(tx, actor.userId, applicationId, "first_workspace_open");
        const { resume } = applicationCvSchema.parse(value);
        if (resume.target_role !== owned.workspace.jobSnapshot.title) throw new DashboardError("CV_ROLE_MISMATCH", "Generate a CV for this application's saved role before saving.", 400);
        let groundedResume: typeof resume;
        const profile = staticProfileSchema.parse(student.user.staticProfileJson);
        const repositories = z.array(githubEvidenceSchema).max(12).parse(student.user.githubCachedReposJson ?? []);
        const target = { target_role: owned.workspace.jobSnapshot.title, job_description: owned.workspace.jobSnapshot.description };
        try {
          const jd = `${target.target_role}\n${target.job_description}`;
          // Feed extractors are intentionally small. Include saved evidence so a
          // valid generated skill is not rejected just because that list omitted it.
          const candidates = [...(owned.job.extractedAtsKeywords ?? []), ...knownTechnologyNames, ...profile.skills, ...repositories.flatMap((repo) => [...repo.languages, ...repo.dependency_frameworks])].filter((keyword) => containsTerm(jd, keyword));
          const keywords = [...new Map(candidates.map((keyword) => [canonicalTechnology(keyword), keyword])).values()];
          validateKeywords({ keywords: keywords.slice(0, 15) }, target);
          if (resume.matched_keywords.length) validateKeywords({ keywords: resume.matched_keywords }, target);
          const grounded = validateGroundedResume({ ...resume,
            education: resume.education.map((row) => ({ ...row, cgpa: row.cgpa ?? null })),
            certifications: resume.certifications.map((row) => ({ ...row, credential_url: row.credential_url ?? null })),
          }, target, keywords, profile, repositories);
          groundedResume = { ...grounded, matched_keywords: grounded.matched_keywords.slice(0, 15) };
        } catch { throw new DashboardError("CV_EVIDENCE_MISMATCH", "This CV no longer matches your saved profile and GitHub evidence. Generate it again before saving.", 400); }
        const review = reviewResumeDraft(groundedResume, { targetRole: target.target_role, jobDescription: target.job_description, profile, repositories });
        if (!review.canSave || !review.resume) throw new DashboardError("CV_EVIDENCE_MISMATCH", "Resolve the resume evidence findings in the resume editor before saving.", 400);
        await saveReviewedResumeVersion(tx, actor.userId, applicationId, review.resume, review);
        return { applicationId, jobId: owned.job.id, stage: applicationStageSchema.parse(owned.application.stage ?? "saved") };
      });
    },
  };
}
export type WorkspaceStore = ReturnType<typeof createWorkspaceStore>;
