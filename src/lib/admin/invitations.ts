import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, ilike, isNull, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { DashboardError } from "../dashboard/read-model";
import { validateInvitationInput } from "../auth/store";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
const { accountInvitations, companies } = schema;

/**
 * Administrators are the verified Google emails listed in ADMIN_EMAILS (comma or space
 * separated). There is no admin role in the database, so nobody can grant it from the app.
 */
export function adminEmails(env: Record<string, string | undefined> = process.env): Set<string> {
  return new Set((env.ADMIN_EMAILS ?? "").split(/[\s,;]+/).map((value) => value.trim().toLowerCase()).filter((value) => value.includes("@")));
}
export function isAdminEmail(email: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  return !!email && adminEmails(env).has(email.trim().toLowerCase());
}

export type InvitationStatus = "pending" | "accepted" | "expired";
export type InvitationRow = { id: string; email: string; role: "tpo" | "company"; collegeName: string; companyName: string | null; status: InvitationStatus; expiresAt: string; createdAt: string };

export function invitationStatus(row: { consumedAt: Date | null; expiresAt: Date }, now = new Date()): InvitationStatus {
  return row.consumedAt ? "accepted" : row.expiresAt <= now ? "expired" : "pending";
}

export function createInvitationAdminStore(db: Database) {
  return {
    async list(limit = 30): Promise<InvitationRow[]> {
      const rows = await db.select({ id: accountInvitations.id, email: accountInvitations.email, role: accountInvitations.role, collegeName: accountInvitations.collegeName, companyName: companies.name, expiresAt: accountInvitations.expiresAt, consumedAt: accountInvitations.consumedAt, createdAt: accountInvitations.createdAt })
        .from(accountInvitations).leftJoin(companies, eq(companies.id, accountInvitations.companyId))
        .orderBy(desc(accountInvitations.createdAt)).limit(limit);
      const now = new Date();
      return rows.map((row) => ({ id: row.id, email: row.email, role: row.role, collegeName: row.collegeName, companyName: row.companyName ?? null, status: invitationStatus(row, now), expiresAt: row.expiresAt.toISOString(), createdAt: row.createdAt.toISOString() }));
    },
    async create(input: unknown): Promise<{ token: string; expiresAt: Date }> {
      const invitation = validateInvitationInput(input);
      if (invitation.companyId) {
        const [company] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, invitation.companyId)).limit(1);
        if (!company) throw new DashboardError("INVITATION_COMPANY", "Choose an existing company for a company invitation.", 400);
      }
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + invitation.expiresInHours * 3_600_000);
      await db.insert(accountInvitations).values({ tokenHash: createHash("sha256").update(token).digest("hex"), email: invitation.email, role: invitation.role, collegeName: invitation.collegeName, companyId: invitation.companyId ?? null, expiresAt });
      return { token, expiresAt };
    },
    /** Cancelling ends an unused invitation now; an accepted one is left as it is. */
    async cancel(id: string): Promise<boolean> {
      const invitationId = z.uuid().parse(id);
      const updated = await db.update(accountInvitations).set({ expiresAt: sql`now()` })
        .where(and(eq(accountInvitations.id, invitationId), isNull(accountInvitations.consumedAt), gt(accountInvitations.expiresAt, sql`now()`)))
        .returning({ id: accountInvitations.id });
      return updated.length > 0;
    },
    async searchCompanies(query: string): Promise<{ id: string; name: string; domain: string | null }[]> {
      const text = z.string().trim().min(2).max(80).parse(query).replace(/[%_\\]/g, (character) => `\\${character}`);
      return db.select({ id: companies.id, name: companies.name, domain: companies.domain }).from(companies)
        .where(or(ilike(companies.name, `%${text}%`), ilike(companies.domain, `%${text}%`))).orderBy(companies.name).limit(8);
    },
  };
}
export type InvitationAdminStore = ReturnType<typeof createInvitationAdminStore>;
