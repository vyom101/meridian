import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import type { WorkspaceActor } from "../workspace/schemas";
import { driveCreateSchema, drivePatchSchema, outreachCreateSchema, outreachPatchSchema } from "./schemas";
import type { CampusStore, ReviewedCampusScope } from "./store";
import type { CampusDrive, CampusWorkspace } from "./types";

const fields = ["title", "description", "location", "workPolicy", "status", "descriptionOrigin", "sourceUrl", "sourceNote", "applicationUrl", "applicationInstructions", "scheduledAt", "applicationDeadline", "timeZone", "minCgpa", "graduationYears", "eligibilityNotes", "stage", "primaryContactId", "appendNote"] as const;
export const campusInterpretationSchema = z.strictObject({ action: z.enum(["create_drive", "update_drive", "create_outreach", "update_outreach"]), targetId: z.uuid(),
  changes: z.array(z.strictObject({ field: z.enum(fields), value: z.string().max(30_000) })).max(20) });
const scopeSchema = z.discriminatedUnion("role", [z.strictObject({ role: z.literal("tpo"), collegeName: z.string().min(1).max(500) }), z.strictObject({ role: z.literal("company"), companyId: z.uuid() })]);
const actionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create_drive"), targetId: z.uuid(), input: driveCreateSchema, requestId: z.uuid() }),
  z.strictObject({ action: z.literal("update_drive"), targetId: z.uuid(), input: drivePatchSchema }),
  z.strictObject({ action: z.literal("create_outreach"), targetId: z.uuid(), input: outreachCreateSchema }),
  z.strictObject({ action: z.literal("update_outreach"), targetId: z.uuid(), input: outreachPatchSchema }),
]);
type Action = z.infer<typeof actionSchema>;
export type CampusProposal = { title: string; fields: { label: string; before: string; after: string }[]; token: string };
export type CampusCandidates = { companies: { id: string; name: string }[]; drives: { id: string; title: string; companyName: string; status: string }[]; outreach: { id: string; companyName: string; collegeName: string; stage: string }[]; contacts: { id: string; companyId: string; name: string }[] };
type Dependencies = { store(): CampusStore; readWorkspace(actor: WorkspaceActor): Promise<CampusWorkspace>; interpret(text: string, role: "tpo" | "company", candidates: CampusCandidates): Promise<unknown>; secret?: string; now?: () => Date };
const detailsError = () => new DashboardError("CAMPUS_PROPOSAL_DETAILS", "I need the exact missing details from you before preparing this change. Include the company or drive, the requested change, and a factual note for a relationship milestone.", 400);
const targetError = () => new DashboardError("CAMPUS_PROPOSAL_TARGET", "I could not identify one matching campus record in your workspace. Name the exact company, college or drive and try again.", 404);
const invalid = () => new DashboardError("CAMPUS_PROPOSAL_INVALID", "This review is invalid or expired. Ask the assistant to prepare it again.", 403);
const normalized = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
const labels: Record<string, string> = { title: "Role title", description: "Job description", location: "Location", workPolicy: "Work policy", status: "Drive status", descriptionOrigin: "Description source", sourceUrl: "Original posting URL", sourceNote: "Source details", applicationUrl: "Application URL", applicationInstructions: "Application instructions", scheduledAt: "Drive date and time", applicationDeadline: "Application deadline", timeZone: "Time zone", minCgpa: "Minimum CGPA", graduationYears: "Graduation years", eligibilityNotes: "Eligibility notes", stage: "Stage", primaryContactId: "Primary contact", notes: "Shared notes" };
const driveFields = ["title", "description", "location", "workPolicy", "status", "descriptionOrigin", "sourceUrl", "sourceNote", "applicationUrl", "applicationInstructions", "scheduledAt", "applicationDeadline", "timeZone", "minCgpa", "graduationYears", "eligibilityNotes"] as const;
const literalFields = new Set(["title", "description", "sourceUrl", "sourceNote", "applicationUrl", "applicationInstructions", "eligibilityNotes", "appendNote"]);
const nullableFields = new Set(["location", "workPolicy", "sourceUrl", "applicationUrl", "scheduledAt", "applicationDeadline", "minCgpa", "primaryContactId"]);

function display(value: unknown, workspace: CampusWorkspace): string {
  if (value === null || value === undefined || value === "" || Array.isArray(value) && !value.length) return "Not set";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "string") {
    const contact = workspace.contacts.find((item) => item.id === value);
    return contact ? `${contact.fullName} · ${contact.jobTitle} · ${contact.linkedinUrl}` : value;
  }
  return String(value);
}
function describe(before: Record<string, unknown>, after: Record<string, unknown>, keys: readonly string[], workspace: CampusWorkspace, creating = false) {
  return keys.filter((key) => creating || JSON.stringify(before[key]) !== JSON.stringify(after[key])).map((key) => ({ label: labels[key] ?? key, before: creating ? "Not set" : display(before[key], workspace), after: display(after[key], workspace) }));
}
function driveValues(drive: CampusDrive): Record<string, unknown> {
  return Object.fromEntries(driveFields.map((key) => [key, drive[key]]));
}
function interpretChanges(changes: z.infer<typeof campusInterpretationSchema>["changes"], text: string, allowed: readonly string[], allowEmpty = false) {
  const result: Record<string, unknown> = {};
  for (const { field, value: raw } of changes) {
    if (!allowed.includes(field) || Object.hasOwn(result, field)) throw detailsError();
    const value = raw.trim();
    if (literalFields.has(field) && value && !normalized(text).includes(normalized(value))) throw detailsError();
    if (!value && !/\b(?:clear|remove|unset|delete|no\s+contact)\b/i.test(text)) throw detailsError();
    if (field === "minCgpa") result[field] = value ? Number(value) : null;
    else if (field === "graduationYears") result[field] = value ? value.split(/[,\s]+/).map(Number) : [];
    else result[field] = !value && nullableFields.has(field) ? null : value;
  }
  if (!changes.length && !allowEmpty) throw detailsError();
  return result;
}
function makeAction(parsed: z.infer<typeof campusInterpretationSchema>, text: string, actor: WorkspaceActor, workspace: CampusWorkspace): { action: Action; title: string; fields: CampusProposal["fields"] } {
  if (actor.role !== "tpo" && actor.role !== "company") throw new DashboardError("CAMPUS_FORBIDDEN", "Campus changes are available to placement officers and company representatives.", 403);
  if (parsed.action !== "update_outreach" && actor.role !== "tpo") throw new DashboardError("CAMPUS_FORBIDDEN", "Only the placement team can create or edit campus drives and new relationships.", 403);
  if (parsed.action === "update_drive") {
    const drive = workspace.drives.find((row) => row.id === parsed.targetId);
    if (!drive) throw targetError();
    const before = driveValues(drive), after = { ...before, ...interpretChanges(parsed.changes, text, driveFields) };
    const input = drivePatchSchema.safeParse({ ...after, expectedRevision: drive.revision });
    if (!input.success) throw detailsError();
    const review = describe(before, input.data, driveFields, workspace);
    if (!review.length) throw detailsError();
    return { action: { action: parsed.action, targetId: drive.id, input: input.data }, title: `Update ${drive.title} · ${drive.companyName} · ${drive.collegeName}`, fields: review };
  }
  if (parsed.action === "create_drive") {
    const company = workspace.companies.find((row) => row.id === parsed.targetId);
    if (!company) throw targetError();
    const defaults = { title: "", description: "", location: null, workPolicy: null, status: "draft", descriptionOrigin: "provided", sourceUrl: null, sourceNote: "", applicationUrl: null, applicationInstructions: "", scheduledAt: null, applicationDeadline: null, timeZone: "Asia/Kolkata", minCgpa: null, graduationYears: [], eligibilityNotes: "" };
    const input = driveCreateSchema.safeParse({ ...defaults, ...interpretChanges(parsed.changes, text, driveFields), companyId: company.id });
    if (!input.success || !["draft", "open"].includes(input.data.status)) throw detailsError();
    return { action: { action: parsed.action, targetId: company.id, input: input.data, requestId: randomUUID() }, title: `Create drive · ${company.name} · ${workspace.collegeName}`, fields: describe({}, input.data, driveFields, workspace, true) };
  }
  const allowed = ["stage", "primaryContactId", "appendNote"];
  const changes = interpretChanges(parsed.changes, text, allowed, parsed.action === "create_outreach");
  if (parsed.action === "create_outreach") {
    const company = workspace.companies.find((row) => row.id === parsed.targetId);
    if (!company) throw targetError();
    if (workspace.outreach.some((row) => row.companyId === company.id)) throw new DashboardError("CAMPUS_PROPOSAL_EXISTS", "This relationship already exists. Ask to update it instead.", 409);
    if (changes.stage !== undefined) throw detailsError();
    const input = outreachCreateSchema.safeParse({ companyId: company.id, primaryContactId: changes.primaryContactId ?? null, notes: changes.appendNote ?? "" });
    if (!input.success) throw detailsError();
    if (input.data.primaryContactId && !workspace.contacts.some((row) => row.id === input.data.primaryContactId && row.companyId === company.id)) throw targetError();
    return { action: { action: parsed.action, targetId: company.id, input: input.data }, title: `Create relationship · ${company.name} · ${workspace.collegeName}`, fields: describe({}, { stage: "lead_discovered_in_datalake", ...input.data }, ["stage", "primaryContactId", "notes"], workspace, true) };
  }
  const relation = workspace.outreach.find((row) => row.id === parsed.targetId);
  if (!relation) throw targetError();
  if (changes.primaryContactId && !workspace.contacts.some((row) => row.id === changes.primaryContactId && row.companyId === relation.companyId)) throw targetError();
  const notes = changes.appendNote ? [relation.notes, changes.appendNote].filter(Boolean).join("\n") : relation.notes;
  const input = outreachPatchSchema.safeParse({ stage: changes.stage ?? relation.stage, primaryContactId: changes.primaryContactId === undefined ? relation.primaryContactId : changes.primaryContactId, notes, expectedUpdatedAt: relation.updatedAt });
  if (!input.success) throw detailsError();
  const review = describe(relation, input.data, ["stage", "primaryContactId", "notes"], workspace);
  if (!review.length || input.data.stage !== relation.stage && (!changes.appendNote || String(changes.appendNote).length < 10)) throw detailsError();
  return { action: { action: parsed.action, targetId: relation.id, input: input.data }, title: `Update relationship · ${relation.companyName} · ${relation.collegeName}`, fields: review };
}

export function createCampusProposalService(dependencies: Dependencies) {
  const now = dependencies.now ?? (() => new Date());
  function key() {
    const secret = dependencies.secret ?? process.env.DASHBOARD_SESSION_SECRET;
    if (!secret || Buffer.byteLength(secret, "utf8") < 32) throw new DashboardError("CAMPUS_PROPOSAL_CONFIGURATION", "Campus review is not configured. Ask an administrator to check sign-in settings.", 503);
    return new TextEncoder().encode(secret);
  }
  return {
    async propose(actor: WorkspaceActor, text: string, scope: ReviewedCampusScope): Promise<CampusProposal> {
      if (actor.role !== "tpo" && actor.role !== "company" || actor.role !== scope.role) throw new DashboardError("CAMPUS_FORBIDDEN", "Campus changes are available to placement officers and company representatives.", 403);
      const workspace = await dependencies.readWorkspace(actor);
      if (workspace.role !== actor.role || scope.role === "tpo" && workspace.collegeName !== scope.collegeName) throw invalid();
      const candidates: CampusCandidates = { companies: workspace.companies.map(({ id, name }) => ({ id, name })), drives: workspace.drives.map(({ id, title, companyName, status }) => ({ id, title, companyName, status })), outreach: workspace.outreach.map(({ id, companyName, collegeName, stage }) => ({ id, companyName, collegeName, stage })), contacts: workspace.contacts.map(({ id, companyId, fullName }) => ({ id, companyId, name: fullName })) };
      const parsed = campusInterpretationSchema.safeParse(await dependencies.interpret(text, actor.role, candidates));
      if (!parsed.success) throw detailsError();
      const review = makeAction(parsed.data, text, actor, workspace);
      const timestamp = Math.floor(now().getTime() / 1000);
      const token = await new SignJWT({ action: review.action, scope }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("placement").setAudience("placement-campus-proposal").setSubject(actor.userId).setIssuedAt(timestamp).setExpirationTime(timestamp + 15 * 60).sign(key());
      return { title: review.title, fields: review.fields, token };
    },
    async confirm(actor: WorkspaceActor, token: string) {
      if (typeof token !== "string" || token.length > 500_000) throw invalid();
      let action: Action, scope: ReviewedCampusScope;
      try {
        const verified = await jwtVerify(token, key(), { algorithms: ["HS256"], issuer: "placement", audience: "placement-campus-proposal", requiredClaims: ["sub", "iat", "exp"], currentDate: now() });
        if (verified.payload.sub !== actor.userId) throw invalid();
        action = actionSchema.parse(verified.payload.action); scope = scopeSchema.parse(verified.payload.scope);
        if (scope.role !== actor.role) throw invalid();
      } catch { throw invalid(); }
      const store = dependencies.store();
      if (action.action === "create_drive") return store.createDrive(actor, action.input, { scope, requestId: action.requestId });
      if (action.action === "update_drive") return store.updateDrive(actor, action.targetId, action.input, { scope });
      if (action.action === "create_outreach") return store.createOutreach(actor, action.input, { scope });
      return store.updateOutreach(actor, action.targetId, action.input, { scope });
    },
  };
}
