import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, exists, gt, gte, isNull, ne, or } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../../db/schema";
import { browserCaptureDevices, browserCaptureEvents, browserCapturePairings } from "../../db/schema/browser-capture";
import { accountAccess } from "../../db/schema/account-access";
import { jobSources } from "../../db/schema/job-sources";
import { DashboardError } from "../dashboard/read-model";
import { createWorkspaceStore } from "../workspace/store";
import type { WorkspaceActor } from "../workspace/schemas";
import {
  canonicalCaptureUrl, captureRequestSchema, captureTokenSchema, extensionOriginSchema, pairingCreateSchema, pairingExchangeSchema,
  type CaptureDevice, type CaptureResult,
} from "./schemas";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const unauthorized = () => new DashboardError("CAPTURE_UNAUTHORIZED", "Pair this extension again from your student workspace.", 401);
function projectDevice(row: typeof browserCaptureDevices.$inferSelect): CaptureDevice {
  return { id: row.id, label: row.label, extensionOrigin: row.extensionOrigin, expiresAt: row.expiresAt.toISOString(), revokedAt: row.revokedAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString() };
}
async function lockStudent(tx: Transaction, actor: WorkspaceActor) {
  if (actor.role !== "student") throw new DashboardError("CAPTURE_FORBIDDEN", "Browser capture requires a student account.", 403);
  const [row] = await tx.select({ id: schema.users.id }).from(schema.users).innerJoin(accountAccess, eq(accountAccess.userId, schema.users.id))
    .where(and(eq(schema.users.id, actor.userId), eq(schema.users.role, "student"), eq(accountAccess.disabled, false))).for("update");
  if (!row) throw new DashboardError("CAPTURE_FORBIDDEN", "This student account is unavailable.", 403);
}

export function createBrowserCaptureStore(db: Database, options: { now?: () => Date } = {}) {
  const currentTime = options.now ?? (() => new Date());
  return {
    async createPairing(actor: WorkspaceActor, value: unknown) {
      const input = pairingCreateSchema.parse(value);
      return db.transaction(async (tx) => {
        await lockStudent(tx, actor);
        const now = currentTime();
        const recent = await tx.select({ id: browserCapturePairings.id }).from(browserCapturePairings)
          .where(and(eq(browserCapturePairings.studentId, actor.userId), gte(browserCapturePairings.createdAt, new Date(now.getTime() - 60 * 60_000))));
        if (recent.length >= 10) throw new DashboardError("CAPTURE_PAIRING_LIMIT", "Too many pairing attempts. Try again in an hour.", 429);
        // New codes invalidate older pending codes for this account.
        await tx.update(browserCapturePairings).set({ consumedAt: now }).where(and(eq(browserCapturePairings.studentId, actor.userId), isNull(browserCapturePairings.consumedAt)));
        const code = randomBytes(32).toString("base64url");
        const expiresAt = new Date(now.getTime() + 5 * 60_000);
        await tx.insert(browserCapturePairings).values({ studentId: actor.userId, codeHash: hash(code), extensionOrigin: `chrome-extension://${input.extensionId}`, label: input.label, expiresAt, createdAt: now });
        return { code, expiresAt: expiresAt.toISOString() };
      });
    },
    async exchangePairing(origin: string, value: unknown) {
      extensionOriginSchema.parse(origin);
      const input = pairingExchangeSchema.parse(value);
      return db.transaction(async (tx) => {
        const [candidate] = await tx.select().from(browserCapturePairings).where(eq(browserCapturePairings.codeHash, hash(input.code))).limit(1);
        if (!candidate || candidate.extensionOrigin !== origin) throw unauthorized();
        await lockStudent(tx, { userId: candidate.studentId, role: "student" });
        const [pairing] = await tx.select().from(browserCapturePairings).where(eq(browserCapturePairings.id, candidate.id)).for("update");
        const now = currentTime();
        if (!pairing || pairing.consumedAt || pairing.expiresAt <= now) throw unauthorized();
        const active = await tx.select().from(browserCaptureDevices).where(and(eq(browserCaptureDevices.studentId, pairing.studentId), isNull(browserCaptureDevices.revokedAt), gt(browserCaptureDevices.expiresAt, now)));
        if (active.filter((device) => device.installationId !== input.installationId || device.extensionOrigin !== origin).length >= 5) {
          throw new DashboardError("CAPTURE_DEVICE_LIMIT", "Revoke an older browser connection before adding another.", 409);
        }
        await tx.update(browserCaptureDevices).set({ revokedAt: now }).where(and(eq(browserCaptureDevices.studentId, pairing.studentId), eq(browserCaptureDevices.extensionOrigin, origin), eq(browserCaptureDevices.installationId, input.installationId), isNull(browserCaptureDevices.revokedAt)));
        const token = `bcap_${randomBytes(32).toString("base64url")}`;
        const [device] = await tx.insert(browserCaptureDevices).values({ studentId: pairing.studentId, tokenHash: hash(token), extensionOrigin: origin,
          installationId: input.installationId, label: pairing.label, expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60_000), createdAt: now }).returning();
        await tx.update(browserCapturePairings).set({ consumedAt: now }).where(eq(browserCapturePairings.id, pairing.id));
        return { token, device: projectDevice(device) };
      });
    },
    async listDevices(actor: WorkspaceActor) {
      return db.transaction(async (tx) => {
        await lockStudent(tx, actor);
        const rows = await tx.select().from(browserCaptureDevices).where(eq(browserCaptureDevices.studentId, actor.userId))
          .orderBy(desc(isNull(browserCaptureDevices.revokedAt)), desc(browserCaptureDevices.createdAt)).limit(30);
        return { devices: rows.map(projectDevice) };
      });
    },
    async revokeDevice(actor: WorkspaceActor, id: string) {
      return db.transaction(async (tx) => {
        await lockStudent(tx, actor);
        const [device] = await tx.update(browserCaptureDevices).set({ revokedAt: currentTime() })
          .where(and(eq(browserCaptureDevices.id, id), eq(browserCaptureDevices.studentId, actor.userId))).returning();
        if (!device) throw new DashboardError("CAPTURE_DEVICE_NOT_FOUND", "This browser connection is unavailable for your account.", 404);
        return { device: projectDevice(device) };
      });
    },
    async hasExtensionOrigin(origin: string, purpose: "pair" | "capture" = "capture") {
      if (!extensionOriginSchema.safeParse(origin).success) return false;
      const table = purpose === "pair" ? browserCapturePairings : browserCaptureDevices;
      const active = purpose === "pair" ? isNull(browserCapturePairings.consumedAt) : isNull(browserCaptureDevices.revokedAt);
      const rows = await db.select({ id: table.id }).from(table).innerJoin(accountAccess, eq(accountAccess.userId, table.studentId))
        .where(and(eq(table.extensionOrigin, origin), gt(table.expiresAt, currentTime()), active, eq(accountAccess.disabled, false))).limit(1);
      return rows.length === 1;
    },
    async capture(origin: string, token: string, value: unknown): Promise<CaptureResult> {
      extensionOriginSchema.parse(origin); captureTokenSchema.parse(token);
      const input = captureRequestSchema.parse(value);
      return db.transaction(async (tx) => {
        const [candidate] = await tx.select().from(browserCaptureDevices).where(eq(browserCaptureDevices.tokenHash, hash(token))).limit(1);
        if (!candidate || candidate.extensionOrigin !== origin) throw unauthorized();
        const actor = { userId: candidate.studentId, role: "student" as const };
        await lockStudent(tx, actor);
        const [device] = await tx.select().from(browserCaptureDevices).where(eq(browserCaptureDevices.id, candidate.id)).for("update");
        const now = currentTime();
        if (!device || device.revokedAt || device.expiresAt <= now) throw unauthorized();
        const fingerprint = hash(JSON.stringify([input.sourceUrl, normalize(input.companyName), normalize(input.title)]));
        const payloadHash = hash(JSON.stringify([fingerprint, input.description ?? null, input.confirmation]));
        const [replayed] = await tx.select().from(browserCaptureEvents).where(and(eq(browserCaptureEvents.studentId, actor.userId), eq(browserCaptureEvents.captureId, input.captureId))).limit(1);
        // Check the caller's idempotency key before deduplicating by fingerprint:
        // another receipt must never conceal a conflicting replay of that key.
        if (replayed && replayed.payloadHash !== payloadHash) throw new DashboardError("CAPTURE_REPLAY_MISMATCH", "This capture ID was already used for different details. Review the application again.", 409);
        const [previous] = replayed ? [replayed] : await tx.select().from(browserCaptureEvents)
          .where(and(eq(browserCaptureEvents.studentId, actor.userId), eq(browserCaptureEvents.fingerprint, fingerprint))).limit(1);
        if (previous) {
          const [application] = await tx.select({ stage: schema.applications.stage }).from(schema.applications).where(and(eq(schema.applications.id, previous.applicationId), eq(schema.applications.studentId, actor.userId)));
          return { applicationId: previous.applicationId, jobId: previous.jobId, stage: application?.stage ?? "applied", duplicate: true };
        }
        const recent = await tx.select({ id: browserCaptureEvents.id }).from(browserCaptureEvents)
          .where(and(eq(browserCaptureEvents.studentId, actor.userId), gte(browserCaptureEvents.createdAt, new Date(now.getTime() - 24 * 60 * 60_000)))).limit(100);
        if (recent.length >= 100) throw new DashboardError("CAPTURE_DAILY_LIMIT", "Today's capture limit has been reached. Your saved applications remain available.", 429);
        // Only an owned pasted role or public source can supply a missing JD.
        // Read at most 50 exact title/company candidates, never another student's private description.
        const ownsJob = exists(tx.select({ id: schema.applications.id }).from(schema.applications)
          .where(and(eq(schema.applications.studentId, actor.userId), eq(schema.applications.jobId, schema.jobs.id))));
        const candidates = await tx.select({ job: schema.jobs, source: jobSources }).from(schema.jobs).innerJoin(schema.companies, eq(schema.jobs.companyId, schema.companies.id))
          .innerJoin(jobSources, eq(jobSources.jobId, schema.jobs.id)).where(and(eq(schema.jobs.title, input.title), eq(schema.companies.name, input.companyName),
            or(ne(jobSources.provider, "manual"), eq(jobSources.board, actor.userId), ownsJob))).limit(50);
        const matched = candidates.find((row) => [row.source.sourceUrl, row.source.applyUrl, row.source.canonicalApplyUrl].some((url) => {
          try { return url !== null && canonicalCaptureUrl(url) === input.sourceUrl; } catch { return false; }
        }));
        if (!matched && !input.description) throw new DashboardError("CAPTURE_JD_REQUIRED", "No accessible saved role matches this URL. Paste the real job description in the extension, then review and retry.", 422);
        // Nested transaction/savepoint uses the workspace API's account checks,
        // locks, snapshots and stage events inside this receipt transaction.
        const workspace = createWorkspaceStore(tx);
        const result = await workspace.createApplication(actor, matched ? { jobId: matched.job.id, stage: "applied", appliedVia: "direct_portal" }
          : { companyName: input.companyName, title: input.title, description: input.description!, sourceUrl: input.sourceUrl, stage: "applied", appliedVia: "direct_portal" });
        await tx.insert(browserCaptureEvents).values({ studentId: actor.userId, deviceId: device.id, captureId: input.captureId, fingerprint, payloadHash,
          applicationId: result.applicationId, jobId: result.jobId, sourceUrl: input.sourceUrl, confirmation: input.confirmation, stage: result.stage, createdAt: now });
        await tx.update(browserCaptureDevices).set({ lastUsedAt: now }).where(eq(browserCaptureDevices.id, device.id));
        return { ...result, duplicate: false };
      });
    },
  };
}
export type BrowserCaptureStore = ReturnType<typeof createBrowserCaptureStore>;
