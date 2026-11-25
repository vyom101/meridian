import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { accountAccess } from "../../db/schema/account-access";
import { campusDrives, type CampusDriveRecord } from "../../db/schema/campus";
import { applications, collegeCompanyOutreach, companies, contactsAndAlumni, jobs, users } from "../../db/schema/tables";
import { DashboardError } from "../dashboard/read-model";
import type { WorkspaceActor } from "../workspace/schemas";
import { campusEligibility } from "./eligibility";
import { driveCreateSchema, drivePatchSchema, driveRequestSchema, outreachCreateSchema, outreachPatchSchema, outreachStages, type DriveCreate, type DrivePatch, type DriveStatus } from "./schemas";
import type { CampusDrive, CampusRelationship, CampusWorkspace } from "./types";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
const forbidden = () => new DashboardError("CAMPUS_FORBIDDEN", "This action is unavailable for your assigned account.", 403);
const notFound = () => new DashboardError("CAMPUS_NOT_FOUND", "This campus record is unavailable for your account.", 404);
const conflict = () => new DashboardError("CAMPUS_CONFLICT", "This record changed. Refresh the campus section, review the latest details and try again.", 409);

async function readActor(tx: Transaction, actor: WorkspaceActor) {
  z.uuid().parse(actor.userId);
  const [row] = await tx.select({ user: { id: users.id, role: users.role, collegeName: users.collegeName, cgpa: users.cgpa, graduationYear: users.graduationYear },
    access: { companyId: accountAccess.companyId } }).from(users)
    .innerJoin(accountAccess, eq(accountAccess.userId, users.id))
    .where(and(eq(users.id, actor.userId), eq(accountAccess.disabled, false))).for("share");
  if (!row || (row.user.role === "company_rep" ? "company" : row.user.role) !== actor.role) throw forbidden();
  if (actor.role === "company" && !row.access.companyId) throw forbidden();
  if (actor.role !== "company" && !row.user.collegeName.trim()) throw forbidden();
  return row;
}

function requireTpo(actor: WorkspaceActor) { if (actor.role !== "tpo") throw forbidden(); }
function requireManager(actor: WorkspaceActor) { if (actor.role !== "tpo" && actor.role !== "company") throw forbidden(); }
export type ReviewedCampusScope = { role: "tpo"; collegeName: string } | { role: "company"; companyId: string };
type ReviewedOptions = { scope?: ReviewedCampusScope; requestId?: string };
function requireReviewedScope(actor: WorkspaceActor, account: Awaited<ReturnType<typeof readActor>>, scope?: ReviewedCampusScope) {
  if (!scope) return;
  if (scope.role !== actor.role || (scope.role === "tpo" ? account.user.collegeName !== scope.collegeName : account.access.companyId !== scope.companyId)) {
    throw new DashboardError("CAMPUS_SCOPE_CHANGED", "Your college or company assignment changed. Request a new review before saving.", 409);
  }
}

async function requireCompany(tx: Transaction, companyId: string) {
  const [company] = await tx.select().from(companies).where(and(eq(companies.id, companyId), isNotNull(companies.domain))).limit(1).for("share");
  if (!company) throw new DashboardError("CAMPUS_COMPANY", "Choose an existing company with a saved website domain from the shared network.", 404);
  return company;
}

async function validateContact(tx: Transaction, companyId: string, contactId: string | null) {
  if (!contactId) return;
  const [contact] = await tx.select({ id: contactsAndAlumni.id }).from(contactsAndAlumni)
    .where(and(eq(contactsAndAlumni.id, contactId), eq(contactsAndAlumni.companyId, companyId))).limit(1).for("share");
  if (!contact) throw new DashboardError("CAMPUS_CONTACT", "Choose a saved contact who belongs to this company.", 400);
}

function metadata(input: DriveCreate | DrivePatch) {
  return {
    status: input.status, descriptionOrigin: input.descriptionOrigin, sourceUrl: input.sourceUrl, sourceNote: input.sourceNote,
    applicationUrl: input.applicationUrl, applicationInstructions: input.applicationInstructions,
    scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
    applicationDeadline: input.applicationDeadline ? new Date(input.applicationDeadline) : null,
    timeZone: input.timeZone, minCgpa: input.minCgpa === null ? null : input.minCgpa.toFixed(2),
    graduationYears: input.graduationYears, eligibilityNotes: input.eligibilityNotes,
  };
}
function jobDetails(input: DriveCreate | DrivePatch) {
  return { title: input.title, jdRawText: input.description, location: input.location, workPolicy: input.workPolicy };
}
function sameDetails(drive: CampusDriveRecord, job: typeof jobs.$inferSelect, input: DrivePatch) {
  const next = metadata(input), nextJob = jobDetails(input);
  return (Object.keys(next) as (keyof typeof next)[]).every((key) => JSON.stringify(drive[key]) === JSON.stringify(next[key]))
    && (Object.keys(nextJob) as (keyof typeof nextJob)[]).every((key) => job[key] === nextJob[key]);
}
const driveTransitions: Record<DriveStatus, DriveStatus[]> = {
  draft: ["draft", "open", "cancelled"], open: ["open", "closed", "completed", "cancelled"],
  closed: ["closed", "open", "completed", "cancelled"], completed: ["completed"], cancelled: ["cancelled"],
};
function projectRelationship(row: typeof collegeCompanyOutreach.$inferSelect, companyName: string): CampusRelationship {
  return { id: row.id, collegeName: row.collegeName, companyId: row.companyId!, companyName, primaryContactId: row.primaryContactId,
    stage: row.tpoStage ?? "lead_discovered_in_datalake", notes: row.notes ?? "", updatedAt: row.updatedAt?.toISOString() ?? null };
}
function projectDrive(drive: CampusDriveRecord, job: typeof jobs.$inferSelect, company: typeof companies.$inferSelect): CampusDrive {
  return { id: drive.id, jobId: job.id, companyId: company.id, companyName: company.name, companyDomain: company.domain, collegeName: drive.collegeName,
    title: job.title, description: job.jdRawText, location: job.location, workPolicy: job.workPolicy,
    status: drive.status, descriptionOrigin: drive.descriptionOrigin, sourceUrl: drive.sourceUrl, sourceNote: drive.sourceNote,
    applicationUrl: drive.applicationUrl, applicationInstructions: drive.applicationInstructions,
    timeZone: drive.timeZone, graduationYears: drive.graduationYears, eligibilityNotes: drive.eligibilityNotes,
    minCgpa: drive.minCgpa === null ? null : Number(drive.minCgpa), scheduledAt: drive.scheduledAt?.toISOString() ?? null, applicationDeadline: drive.applicationDeadline?.toISOString() ?? null,
    revision: drive.revision, updatedAt: drive.updatedAt.toISOString(), eligibility: null, application: null };
}

async function requestableColleges(tx: Transaction) {
  const rows = await tx.select({ name: users.collegeName, placementTeam: sql<boolean>`bool_or(${users.role} = 'tpo')` }).from(users)
    .innerJoin(accountAccess, eq(accountAccess.userId, users.id))
    .where(and(inArray(users.role, ["student", "tpo"]), eq(accountAccess.disabled, false), sql`trim(${users.collegeName}) <> ''`))
    .groupBy(users.collegeName).orderBy(asc(users.collegeName)).limit(200);
  // One entry per college even if accounts differ only in capitalisation or spacing.
  const colleges = new Map<string, { name: string; hasPlacementTeam: boolean }>();
  for (const row of rows) {
    const key = row.name.trim().replace(/\s+/g, " ").toLowerCase();
    const known = colleges.get(key);
    if (!known) colleges.set(key, { name: row.name.trim(), hasPlacementTeam: !!row.placementTeam });
    else if (row.placementTeam && !known.hasPlacementTeam) colleges.set(key, { name: row.name.trim(), hasPlacementTeam: true });
  }
  return [...colleges.values()];
}

export function createCampusStore(db: Database) {
  return {
    async readWorkspace(actor: WorkspaceActor): Promise<CampusWorkspace> {
      return db.transaction(async (tx) => {
        const account = await readActor(tx, actor);
        const college = account.user.collegeName, companyId = account.access.companyId;
        const driveScope = actor.role === "company" ? eq(jobs.companyId, companyId!) : eq(campusDrives.collegeName, college);
        const rows = await tx.select({ drive: campusDrives, job: jobs, company: companies }).from(campusDrives)
          .innerJoin(jobs, eq(jobs.id, campusDrives.jobId)).innerJoin(companies, eq(companies.id, jobs.companyId))
          .where(and(driveScope, actor.role === "student" ? ne(campusDrives.status, "draft") : undefined))
          .orderBy(desc(campusDrives.createdAt), asc(campusDrives.id));
        // Drives created by a company representative are requests the college has to accept.
        const creatorIds = [...new Set(rows.map(({ drive }) => drive.createdByUserId))];
        const companyCreators = new Set(creatorIds.length ? (await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, creatorIds), eq(users.role, "company_rep")))).map((row) => row.id) : []);
        const drives = rows.map(({ drive, job, company }) => ({ ...projectDrive(drive, job, company), requestedByCompany: companyCreators.has(drive.createdByUserId),
          eligibility: actor.role === "student" ? campusEligibility(drive, account.user) : null }));
        if (actor.role === "student") {
          const owned = drives.length ? await tx.select({ id: applications.id, jobId: applications.jobId, stage: applications.stage }).from(applications)
            .where(and(eq(applications.studentId, actor.userId), inArray(applications.jobId, drives.map((drive) => drive.jobId)))) : [];
          for (const drive of drives) {
            const application = owned.find((row) => row.jobId === drive.jobId);
            drive.application = application ? { id: application.id, stage: application.stage } : null;
          }
          return { role: actor.role, collegeName: college, drives, outreach: [], companies: [], contacts: [] };
        }
        const relationships = await tx.select({ outreach: collegeCompanyOutreach, companyName: companies.name }).from(collegeCompanyOutreach)
          .innerJoin(companies, eq(companies.id, collegeCompanyOutreach.companyId))
          .where(actor.role === "tpo" ? eq(collegeCompanyOutreach.collegeName, college) : eq(collegeCompanyOutreach.companyId, companyId!))
          .orderBy(desc(collegeCompanyOutreach.updatedAt), asc(collegeCompanyOutreach.id));
        const choices = await tx.select({ id: companies.id, name: companies.name, domain: companies.domain }).from(companies)
          .where(and(isNotNull(companies.domain), actor.role === "company" ? eq(companies.id, companyId!) : undefined)).orderBy(asc(companies.name));
        const companyIds = [...new Set([...choices.map((row) => row.id), ...relationships.flatMap(({ outreach }) => outreach.companyId ? [outreach.companyId] : [])])];
        const contacts = companyIds.length ? await tx.select({ id: contactsAndAlumni.id, companyId: contactsAndAlumni.companyId, fullName: contactsAndAlumni.fullName,
          jobTitle: contactsAndAlumni.jobTitle, email: contactsAndAlumni.email, linkedinUrl: contactsAndAlumni.linkedinUrl }).from(contactsAndAlumni)
          .where(inArray(contactsAndAlumni.companyId, companyIds)).orderBy(asc(contactsAndAlumni.fullName)) : [];
        // Colleges a company can ask for a drive: those whose students or placement team use Placement.
        const colleges = actor.role === "company" ? await requestableColleges(tx) : undefined;
        return { role: actor.role, collegeName: college, drives, outreach: relationships.map(({ outreach, companyName }) => projectRelationship(outreach, companyName)),
          companies: choices, contacts: contacts.flatMap((row) => row.companyId ? [{ ...row, companyId: row.companyId }] : []), ...(colleges ? { colleges } : {}) };
      });
    },

    async createDrive(actor: WorkspaceActor, value: unknown, options: ReviewedOptions = {}) {
      requireTpo(actor);
      const input = driveCreateSchema.parse(value);
      if (input.status !== "draft" && input.status !== "open") throw new DashboardError("CAMPUS_STAGE_TRANSITION", "Create a draft or open drive first.", 400);
      return db.transaction(async (tx) => {
        const account = await readActor(tx, actor);
        requireReviewedScope(actor, account, options.scope);
        await requireCompany(tx, input.companyId);
        const driveId = options.requestId ? z.uuid().parse(options.requestId) : randomUUID();
        if (options.requestId) {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`campus:reviewed-drive:${driveId}`}, 0))`);
          const [existing] = await tx.select().from(campusDrives).where(eq(campusDrives.id, driveId)).for("update");
          if (existing) {
            if (existing.createdByUserId !== actor.userId || existing.collegeName !== account.user.collegeName) throw notFound();
            return { driveId, jobId: existing.jobId, revision: existing.revision };
          }
        }
        const jobId = randomUUID();
        await tx.insert(jobs).values({ id: jobId, companyId: input.companyId, ...jobDetails(input), channel: "on_campus_tpo" });
        await tx.insert(campusDrives).values({ id: driveId, jobId, collegeName: account.user.collegeName, createdByUserId: actor.userId, ...metadata(input) });
        return { driveId, jobId, revision: 1 };
      });
    },

    async updateDrive(actor: WorkspaceActor, driveId: string, value: unknown, options: ReviewedOptions = {}) {
      requireTpo(actor); z.uuid().parse(driveId);
      const input = drivePatchSchema.parse(value);
      return db.transaction(async (tx) => {
        const account = await readActor(tx, actor);
        requireReviewedScope(actor, account, options.scope);
        // Lock the job before drive metadata, matching student application saves.
        const [joined] = await tx.select({ job: jobs }).from(jobs).innerJoin(campusDrives, eq(jobs.id, campusDrives.jobId))
          .where(and(eq(campusDrives.id, driveId), eq(campusDrives.collegeName, account.user.collegeName))).for("update", { of: jobs });
        if (!joined) throw notFound();
        const [drive] = await tx.select().from(campusDrives).where(eq(campusDrives.id, driveId)).for("update");
        const row = { drive, job: joined.job };
        const result = { driveId, jobId: row.job.id, revision: row.drive.revision };
        if (sameDetails(row.drive, row.job, input)) return result;
        if (row.drive.revision !== input.expectedRevision) throw conflict();
        if (!driveTransitions[row.drive.status].includes(input.status)) throw new DashboardError("CAMPUS_STAGE_TRANSITION", "A completed or cancelled drive cannot be reopened. Create a new drive instead.", 409);
        await tx.update(jobs).set({ ...jobDetails(input), extractedAtsKeywords: null, jdEmbedding: null }).where(eq(jobs.id, row.job.id));
        await tx.update(campusDrives).set({ ...metadata(input), revision: row.drive.revision + 1, updatedAt: new Date() }).where(eq(campusDrives.id, driveId));
        return { ...result, revision: row.drive.revision + 1 };
      });
    },

    /**
     * A recruiter asks a college for a campus drive. It is saved as a draft drive for that college
     * (students never see drafts) and the college–company relationship moves to "role shared".
     * The college's placement team opens or declines it.
     */
    async requestDrive(actor: WorkspaceActor, value: unknown) {
      if (actor.role !== "company") throw forbidden();
      const input = driveRequestSchema.parse(value);
      return db.transaction(async (tx) => {
        const account = await readActor(tx, actor);
        // The representative's own assigned company; a saved website domain is not required here.
        const [company] = await tx.select().from(companies).where(eq(companies.id, account.access.companyId!)).limit(1).for("share");
        if (!company) throw forbidden();
        const wanted = input.collegeName.replace(/\s+/g, " ").toLowerCase();
        const college = (await requestableColleges(tx)).find((row) => row.name.replace(/\s+/g, " ").toLowerCase() === wanted);
        if (!college) throw new DashboardError("CAMPUS_COLLEGE", "Choose a college from the list of colleges using Placement.", 400);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`campus:request:${company.id}:${college.name}:${input.title.toLowerCase()}`}, 0))`);
        // Asking twice for the same role while a request is waiting changes nothing.
        const [waiting] = await tx.select({ id: campusDrives.id, jobId: campusDrives.jobId }).from(campusDrives).innerJoin(jobs, eq(jobs.id, campusDrives.jobId))
          .where(and(eq(jobs.companyId, company.id), eq(campusDrives.collegeName, college.name), eq(campusDrives.status, "draft"), sql`lower(${jobs.title}) = ${input.title.toLowerCase()}`)).limit(1);
        if (waiting) return { driveId: waiting.id, jobId: waiting.jobId, duplicate: true };
        const jobId = randomUUID(), driveId = randomUUID();
        await tx.insert(jobs).values({ id: jobId, companyId: company.id, title: input.title, jdRawText: input.description, location: input.location, workPolicy: input.workPolicy, channel: "on_campus_tpo" });
        await tx.insert(campusDrives).values({ id: driveId, jobId, collegeName: college.name, createdByUserId: actor.userId, status: "draft", descriptionOrigin: "provided",
          sourceUrl: null, sourceNote: (`Requested by ${company.name} through Placement.${input.note ? ` Note: ${input.note}` : ""}`).slice(0, 500),
          applicationUrl: input.applicationUrl, applicationInstructions: input.applicationInstructions,
          scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null, applicationDeadline: input.applicationDeadline ? new Date(input.applicationDeadline) : null,
          minCgpa: input.minCgpa === null ? null : input.minCgpa.toFixed(2), graduationYears: input.graduationYears, eligibilityNotes: input.eligibilityNotes });
        // Record it on the relationship both sides already share.
        const line = `${company.name} requested a campus drive for ${input.title}.`;
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`campus:outreach:${college.name}:${company.id}`}, 0))`);
        const [existing] = await tx.select().from(collegeCompanyOutreach).where(and(eq(collegeCompanyOutreach.collegeName, college.name), eq(collegeCompanyOutreach.companyId, company.id)))
          .orderBy(asc(collegeCompanyOutreach.id)).limit(1).for("update");
        if (!existing) await tx.insert(collegeCompanyOutreach).values({ id: randomUUID(), collegeName: college.name, companyId: company.id, primaryContactId: null, tpoStage: "jd_shared", notes: line, updatedAt: new Date() });
        else {
          const current = existing.tpoStage ?? "lead_discovered_in_datalake";
          const stage = outreachStages.indexOf(current) < outreachStages.indexOf("jd_shared") ? "jd_shared" : current;
          await tx.update(collegeCompanyOutreach).set({ tpoStage: stage, notes: [existing.notes, line].filter(Boolean).join("\n").slice(-5000), updatedAt: new Date() }).where(eq(collegeCompanyOutreach.id, existing.id));
        }
        return { driveId, jobId, duplicate: false };
      });
    },

    async createOutreach(actor: WorkspaceActor, value: unknown, options: ReviewedOptions = {}) {
      requireTpo(actor);
      const input = outreachCreateSchema.parse(value);
      return db.transaction(async (tx) => {
        const account = await readActor(tx, actor);
        requireReviewedScope(actor, account, options.scope);
        await requireCompany(tx, input.companyId);
        await validateContact(tx, input.companyId, input.primaryContactId);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`campus:outreach:${account.user.collegeName}:${input.companyId}`}, 0))`);
        const [existing] = await tx.select().from(collegeCompanyOutreach).where(and(eq(collegeCompanyOutreach.collegeName, account.user.collegeName), eq(collegeCompanyOutreach.companyId, input.companyId)))
          .orderBy(asc(collegeCompanyOutreach.id)).limit(1).for("update");
        if (existing) {
          if (options.scope && (existing.primaryContactId !== input.primaryContactId || (existing.notes ?? "") !== input.notes || (existing.tpoStage ?? "lead_discovered_in_datalake") !== "lead_discovered_in_datalake")) throw conflict();
          return { outreachId: existing.id, updatedAt: existing.updatedAt?.toISOString() ?? null };
        }
        const now = new Date(), outreachId = randomUUID();
        await tx.insert(collegeCompanyOutreach).values({ id: outreachId, collegeName: account.user.collegeName, companyId: input.companyId,
          primaryContactId: input.primaryContactId, tpoStage: "lead_discovered_in_datalake", notes: input.notes, updatedAt: now });
        return { outreachId, updatedAt: now.toISOString() };
      });
    },

    async updateOutreach(actor: WorkspaceActor, outreachId: string, value: unknown, options: ReviewedOptions = {}) {
      requireManager(actor); z.uuid().parse(outreachId);
      const input = outreachPatchSchema.parse(value);
      return db.transaction(async (tx) => {
        const account = await readActor(tx, actor);
        requireReviewedScope(actor, account, options.scope);
        const [row] = await tx.select().from(collegeCompanyOutreach).where(and(eq(collegeCompanyOutreach.id, outreachId),
          actor.role === "tpo" ? eq(collegeCompanyOutreach.collegeName, account.user.collegeName) : eq(collegeCompanyOutreach.companyId, account.access.companyId!))).for("update");
        if (!row?.companyId) throw notFound();
        await validateContact(tx, row.companyId, input.primaryContactId);
        const oldStage = row.tpoStage ?? "lead_discovered_in_datalake", previousDate = row.updatedAt?.toISOString() ?? null;
        if (input.stage === oldStage && input.notes === (row.notes ?? "") && input.primaryContactId === row.primaryContactId) return { outreachId, updatedAt: previousDate };
        if (previousDate !== (input.expectedUpdatedAt === null ? null : new Date(input.expectedUpdatedAt).toISOString())) throw conflict();
        const advance = outreachStages.indexOf(input.stage) - outreachStages.indexOf(oldStage);
        if (advance < 0 || advance > 1) throw new DashboardError("CAMPUS_STAGE_TRANSITION", "Record one next stage at a time. Earlier relationship stages cannot be removed.", 409);
        if (advance > 0 && (input.notes.length < 10 || input.notes === (row.notes ?? "").trim())) throw new DashboardError("CAMPUS_STAGE_NOTE", "Add a new note describing the communication or milestone before advancing the stage.", 400);
        const now = new Date(Math.max(Date.now(), (row.updatedAt?.getTime() ?? 0) + 1));
        await tx.update(collegeCompanyOutreach).set({ tpoStage: input.stage, primaryContactId: input.primaryContactId, notes: input.notes, updatedAt: now }).where(eq(collegeCompanyOutreach.id, outreachId));
        return { outreachId, updatedAt: now.toISOString() };
      });
    },
  };
}
export type CampusStore = ReturnType<typeof createCampusStore>;
