import { createHash, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { DashboardError } from "../dashboard/read-model";
import type { DashboardSession } from "../dashboard/session";
import type { GoogleIdentity, WorkspaceAccount } from "./types";
import { normalizeCollegeName } from "../college-name";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
const { users, companies, accountAccess, accountInvitations } = schema;
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const emailSchema = z.email().max(320).transform((value) => value.toLowerCase());
const identitySchema = z.strictObject({ subject: z.string().min(1).max(255).regex(/^[\x21-\x7e]+$/), email: emailSchema, fullName: z.string().trim().min(1).max(160) });
const invitationSchema = z.strictObject({ email: emailSchema, role: z.enum(["tpo", "company"]), collegeName: z.string().trim().min(1).max(180).transform(normalizeCollegeName), companyId: z.uuid().optional(), expiresInHours: z.number().int().min(1).max(168).default(24) }).superRefine((value, context) => {
  if ((value.role === "company") !== Boolean(value.companyId)) context.addIssue({ code: "custom", path: ["companyId"], message: "Company representatives require one company; placement officers cannot have a company grant." });
});
export type InvitationInput = z.input<typeof invitationSchema>;
export function validateInvitationInput(input: unknown) { return invitationSchema.parse(input); }
type Access = typeof accountAccess.$inferSelect;
type User = typeof users.$inferSelect;
type Authenticated = { account: WorkspaceAccount; session: DashboardSession };

function project(user: User, access: Access): Authenticated {
  if (access.disabled) throw new DashboardError("ACCOUNT_DISABLED", "Your account access has been disabled. Contact an administrator.", 401);
  if (!access.googleSubject || !user.role || (user.role === "company_rep" ? !access.companyId : Boolean(access.companyId))) throw new DashboardError("ACCOUNT_ACCESS", "This account does not have valid workspace access.", 401);
  const role = user.role === "company_rep" ? "company" : user.role;
  return {
    account: { userId: user.id, role, companyId: access.companyId, fullName: user.fullName, email: user.email, collegeName: user.collegeName, profileComplete: access.profileComplete, collegeSharing: access.collegeSharing },
    session: { userId: user.id, ...(access.companyId ? { companyId: access.companyId } : {}), sessionVersion: access.sessionVersion },
  };
}

function uniqueConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  return ("code" in error && error.code === "23505") || ("cause" in error && uniqueConflict(error.cause));
}

export function createAccountStore(db: Database) {
  async function resolveGoogleIdentity(input: GoogleIdentity, inviteToken?: string): Promise<Authenticated> {
    const identity = identitySchema.parse(input);
    if (inviteToken !== undefined && !tokenSchema.safeParse(inviteToken).success) throw new DashboardError("INVITATION_INVALID", "This invitation is invalid or expired. Ask for a new invitation.", 403);
    // A concurrent first login may win the subject/email unique key. Re-read once
    // after its transaction commits; never recover by implicitly linking emails.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await db.transaction(async (tx) => {
          const [invitation] = inviteToken ? await tx.select().from(accountInvitations).where(eq(accountInvitations.tokenHash, createHash("sha256").update(inviteToken).digest("hex"))).for("update") : [];
          if (inviteToken && (!invitation || invitation.consumedAt || invitation.expiresAt <= new Date() || invitation.email !== identity.email)) throw new DashboardError("INVITATION_INVALID", "This invitation is invalid, expired, or belongs to a different email address.", 403);
          const [known] = await tx.select({ access: accountAccess, user: users }).from(accountAccess).innerJoin(users, eq(users.id, accountAccess.userId)).where(eq(accountAccess.googleSubject, identity.subject)).for("update");
          let user = known?.user;
          let access = known?.access;
          if (access?.disabled) throw new DashboardError("ACCOUNT_DISABLED", "Your account access has been disabled. Contact an administrator.", 401);
          if (!user) {
            const [emailUser] = await tx.select().from(users).where(sql`lower(${users.email}) = ${identity.email}`).for("update");
            if (emailUser) {
              const [emailAccess] = await tx.select().from(accountAccess).where(eq(accountAccess.userId, emailUser.id)).for("update");
              // An explicit administrator invitation can bind a pre-created account.
              if (!invitation || emailAccess?.googleSubject) throw new DashboardError("ACCOUNT_LINK_REQUIRED", "An account already uses this email address. Ask an administrator to review account access.", 403);
              if (emailAccess?.disabled) throw new DashboardError("ACCOUNT_DISABLED", "Your account access has been disabled. Contact an administrator.", 401);
              user = emailUser;
              access = emailAccess;
            } else {
              [user] = await tx.insert(users).values({ role: "student", fullName: identity.fullName, email: identity.email, collegeName: "", staticProfileJson: { past_experience: [], education: [], certificates: [], skills: [] } }).returning();
            }
          }
          if (invitation) {
            // Invitations grant access, not an email-based takeover of a bound user.
            if (user.email.toLowerCase() !== identity.email) throw new DashboardError("INVITATION_INVALID", "The invitation must match the account's verified email address.", 403);
            [user] = await tx.update(users).set({ role: invitation.role === "company" ? "company_rep" : "tpo", collegeName: invitation.collegeName }).where(eq(users.id, user.id)).returning();
          }
          const values = { userId: user.id, googleSubject: identity.subject, companyId: invitation ? invitation.companyId : access?.companyId ?? null, disabled: false, sessionVersion: access ? access.sessionVersion + (invitation ? 1 : 0) : 1, profileComplete: invitation ? true : access?.profileComplete ?? false, collegeSharing: access?.collegeSharing ?? false };
          if (access) [access] = await tx.update(accountAccess).set(values).where(eq(accountAccess.userId, user.id)).returning();
          else [access] = await tx.insert(accountAccess).values(values).returning();
          if (invitation) await tx.update(accountInvitations).set({ consumedAt: new Date() }).where(eq(accountInvitations.id, invitation.id));
          return project(user, access);
        });
      } catch (error) {
        if (attempt === 0 && uniqueConflict(error)) continue;
        throw error;
      }
    }
    throw new DashboardError("ACCOUNT_ACCESS", "Account access could not be completed. Try again.", 503);
  }

  return {
    resolveGoogleIdentity,
    async readAccount(session: DashboardSession): Promise<WorkspaceAccount> {
      const userId = z.uuid().parse(session.userId);
      const [row] = await db.select({ user: users, access: accountAccess }).from(users).innerJoin(accountAccess, eq(users.id, accountAccess.userId)).where(eq(users.id, userId)).limit(1);
      if (!row) throw new DashboardError("ACCOUNT_ACCESS", "Your account no longer has workspace access. Sign in again.", 401);
      const result = project(row.user, row.access);
      if (!session.sessionVersion || session.sessionVersion !== row.access.sessionVersion || (session.companyId ?? null) !== row.access.companyId) throw new DashboardError("SESSION_REVOKED", "Your sign-in session has ended. Sign in again to continue.", 401);
      return result.account;
    },
    async revokeSessions(userId: string): Promise<void> {
      z.uuid().parse(userId);
      await db.update(accountAccess).set({ sessionVersion: sql`${accountAccess.sessionVersion} + 1` }).where(eq(accountAccess.userId, userId));
    },
    async createInvitation(input: unknown): Promise<{ token: string; expiresAt: Date }> {
      const invitation = validateInvitationInput(input);
      if (invitation.companyId) {
        const [company] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, invitation.companyId)).limit(1);
        if (!company) throw new DashboardError("INVITATION_COMPANY", "Create or select an existing company before issuing this invitation.", 400);
      }
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + invitation.expiresInHours * 3_600_000);
      await db.insert(accountInvitations).values({ tokenHash: createHash("sha256").update(token).digest("hex"), email: invitation.email, role: invitation.role, collegeName: invitation.collegeName, companyId: invitation.companyId ?? null, expiresAt });
      return { token, expiresAt };
    },
  };
}
