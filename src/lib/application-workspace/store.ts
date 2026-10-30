import { createHash } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { users, applications } from "../../db/schema/tables";
import { accountAccess } from "../../db/schema/account-access";
import { applicationResumeVersions, applicationStageEvents, applicationWorkspaces } from "../../db/schema/application-workspace";
import { staticProfileSchema, githubEvidenceSchema } from "../agents/cv-generator/schemas";
import type { TailoredCv } from "../../db/schema/profile-types";
import { DashboardError } from "../dashboard/read-model";
import { reviewResumeDraft } from "../resumes/review";
import type { ResumeIdentity, ResumeReview } from "../resumes/types";
import type { WorkspaceActor } from "../workspace/schemas";
import { ensureApplicationWorkspace, type WorkspaceDatabase, type WorkspaceTransaction } from "./history";
import { resumeReviewInputSchema, resumeSaveInputSchema, resumeUsedInputSchema, workspaceDetailPatchSchema } from "./schemas";

const notFound = () => new DashboardError("APPLICATION_NOT_FOUND", "This application is unavailable for your account.", 404);
async function readStudent(tx: WorkspaceTransaction, actor: WorkspaceActor) {
  if (actor.role !== "student") throw new DashboardError("WORKSPACE_FORBIDDEN", "This action requires a student account.", 403);
  z.uuid().parse(actor.userId);
  const [row] = await tx.select({ user: users }).from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id))
    .where(and(eq(users.id, actor.userId), eq(users.role, "student"), eq(accountAccess.disabled, false))).for("update");
  if (!row) throw new DashboardError("WORKSPACE_FORBIDDEN", "This student account is unavailable. Sign in again.", 403);
  return row.user;
}
const iso = (date: Date | null) => date?.toISOString() ?? null;
function projectVersion(row: typeof applicationResumeVersions.$inferSelect) {
  return { id: row.id, version: row.version, resume: row.resume, identity: row.identity, review: row.review, createdAt: row.createdAt.toISOString() };
}
async function detail(tx: WorkspaceTransaction, studentId: string, applicationId: string) {
  const { application, job, workspace } = await ensureApplicationWorkspace(tx, studentId, applicationId, "first_workspace_open");
  const events = await tx.select().from(applicationStageEvents).where(eq(applicationStageEvents.applicationId, applicationId)).orderBy(asc(applicationStageEvents.sequence));
  const versions = await tx.select().from(applicationResumeVersions).where(eq(applicationResumeVersions.applicationId, applicationId)).orderBy(asc(applicationResumeVersions.version));
  return { applicationId, jobId: job.id, title: workspace.jobSnapshot.title, companyName: workspace.jobSnapshot.companyName, stage: application.stage ?? "saved", appliedVia: application.appliedVia,
    notes: workspace.notes, deadlineAt: iso(workspace.deadlineAt), interviewAt: iso(workspace.interviewAt), interviewTimeZone: workspace.interviewTimeZone, interviewUrl: workspace.interviewUrl,
    interviewLocation: workspace.interviewLocation, contacts: workspace.contacts, revision: workspace.revision, jobSnapshot: workspace.jobSnapshot,
    stageHistory: events.map((event) => ({ id: event.id, fromStage: event.fromStage, toStage: event.toStage, source: event.source, reason: event.reason, occurredAt: event.occurredAt.toISOString(), recordedAt: event.recordedAt.toISOString() })),
    resumeVersions: versions.map(projectVersion), usedResumeVersionId: workspace.usedResumeVersionId };
}
function makeReview(user: typeof users.$inferSelect, snapshot: { title: string; description: string }, resume: unknown) {
  return reviewResumeDraft(resume, { targetRole: snapshot.title, jobDescription: snapshot.description, profile: staticProfileSchema.parse(user.staticProfileJson), repositories: z.array(githubEvidenceSchema).max(12).parse(user.githubCachedReposJson ?? []) });
}
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
// A shared transactional path for the strict generated-CV compatibility API.
// Callers must have authenticated and locked the student and owned application.
export async function saveReviewedResumeVersion(tx: WorkspaceTransaction, studentId: string, applicationId: string, resume: TailoredCv, review: ResumeReview) {
  const { workspace } = await ensureApplicationWorkspace(tx, studentId, applicationId, "first_workspace_open");
  const [user] = await tx.select().from(users).where(eq(users.id, studentId));
  if (!user) throw notFound();
  const identity: ResumeIdentity = { fullName: user.fullName, email: user.email, githubUrl: user.githubUsername ? `https://github.com/${user.githubUsername}` : null, linkedinUrl: user.linkedinUrl };
  const contentHash = createHash("sha256").update(stable({ resume, identity })).digest("hex");
  let [version] = await tx.select().from(applicationResumeVersions).where(and(eq(applicationResumeVersions.applicationId, applicationId), eq(applicationResumeVersions.contentHash, contentHash)));
  if (!version) {
    const [count] = await tx.select({ next: sql<number>`coalesce(max(${applicationResumeVersions.version}), 0) + 1` }).from(applicationResumeVersions).where(eq(applicationResumeVersions.applicationId, applicationId));
    [version] = await tx.insert(applicationResumeVersions).values({ applicationId, version: Number(count.next), contentHash, resume, identity, review }).returning();
  }
  await tx.update(applications).set({ tailoredCvJson: resume, tailoredCvPdfUrl: null }).where(and(eq(applications.id, applicationId), eq(applications.studentId, studentId)));
  return { version: projectVersion(version), usedResumeVersionId: workspace.usedResumeVersionId };
}
export function createApplicationWorkspaceStore(db: WorkspaceDatabase) {
  async function run<T>(actor: WorkspaceActor, id: string, work: (tx: WorkspaceTransaction, user: typeof users.$inferSelect) => Promise<T>) {
    z.uuid().parse(id);
    return db.transaction(async (tx) => work(tx, await readStudent(tx, actor)));
  }
  return {
    read: (actor: WorkspaceActor, id: string) => run(actor, id, (tx) => detail(tx, actor.userId, id)),
    patch: (actor: WorkspaceActor, id: string, value: unknown) => run(actor, id, async (tx) => {
      const input = workspaceDetailPatchSchema.parse(value); const { workspace } = await ensureApplicationWorkspace(tx, actor.userId, id, "first_workspace_open");
      if (workspace.revision !== input.revision) throw new DashboardError("WORKSPACE_CONFLICT", "This workspace changed in another tab. Reload it before saving.", 409);
      const { revision, deadlineAt, interviewAt, ...fields } = input;
      const changed = await tx.update(applicationWorkspaces).set({ ...fields, deadlineAt: deadlineAt ? new Date(deadlineAt) : null, interviewAt: interviewAt ? new Date(interviewAt) : null, revision: revision + 1 })
        .where(and(eq(applicationWorkspaces.applicationId, id), eq(applicationWorkspaces.revision, revision))).returning();
      if (!changed.length) throw new DashboardError("WORKSPACE_CONFLICT", "This workspace changed in another tab. Reload it before saving.", 409);
      return detail(tx, actor.userId, id);
    }),
    reviewResume: (actor: WorkspaceActor, id: string, value: unknown) => run(actor, id, async (tx, user) => { const { resume } = resumeReviewInputSchema.parse(value); const { workspace } = await ensureApplicationWorkspace(tx, actor.userId, id, "first_workspace_open"); return makeReview(user, workspace.jobSnapshot, resume); }),
    saveResume: (actor: WorkspaceActor, id: string, value: unknown) => run(actor, id, async (tx, user) => {
      const input = resumeSaveInputSchema.parse(value); const { workspace } = await ensureApplicationWorkspace(tx, actor.userId, id, "first_workspace_open");
      const review = makeReview(user, workspace.jobSnapshot, input.resume);
      if (!review.canSave || !review.resume) throw new DashboardError("RESUME_REVIEW_FAILED", "Resolve the resume review errors before saving.", 400);
      if (review.issues.some((issue) => issue.severity === "warning") && !input.acknowledgeWarnings) throw new DashboardError("RESUME_WARNINGS_UNACKNOWLEDGED", "Review and acknowledge the evidence warnings before saving.", 400);
      return saveReviewedResumeVersion(tx, actor.userId, id, review.resume, review);
    }),
    useResume: (actor: WorkspaceActor, id: string, value: unknown) => run(actor, id, async (tx) => {
      const { versionId } = resumeUsedInputSchema.parse(value); const { application, workspace } = await ensureApplicationWorkspace(tx, actor.userId, id, "first_workspace_open");
      const [version] = await tx.select().from(applicationResumeVersions).where(and(eq(applicationResumeVersions.id, versionId), eq(applicationResumeVersions.applicationId, id)));
      if (!version) throw new DashboardError("RESUME_VERSION_NOT_FOUND", "This saved version is unavailable for this application.", 404);
      if (!application.stage || application.stage === "saved") throw new DashboardError("APPLICATION_NOT_SUBMITTED", "Mark the application submitted before selecting its submitted resume.", 409);
      if (workspace.usedResumeVersionId !== versionId) await tx.update(applicationWorkspaces).set({ usedResumeVersionId: versionId, revision: workspace.revision + 1 }).where(eq(applicationWorkspaces.applicationId, id));
      return { usedResumeVersionId: versionId };
    }),
    readResumeVersion: (actor: WorkspaceActor, id: string, versionId: string) => run(actor, id, async (tx) => {
      z.uuid().parse(versionId); await ensureApplicationWorkspace(tx, actor.userId, id, "first_workspace_open");
      const [version] = await tx.select().from(applicationResumeVersions).where(and(eq(applicationResumeVersions.id, versionId), eq(applicationResumeVersions.applicationId, id)));
      if (!version) throw new DashboardError("RESUME_VERSION_NOT_FOUND", "This saved version is unavailable for this application.", 404);
      return projectVersion(version);
    }),
  };
}
export type ApplicationWorkspaceStore = ReturnType<typeof createApplicationWorkspaceStore>;
export type ApplicationWorkspaceDetail = Awaited<ReturnType<ApplicationWorkspaceStore["read"]>>;
