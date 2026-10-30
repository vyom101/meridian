import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { DashboardError } from "../dashboard/read-model";

export function createProfileImportUsageStore(db: PgDatabase<PgQueryResultHKT, typeof schema>, options: { now(): Date } = { now: () => new Date() }) {
  const { users, accountAccess, profileImportUsage } = schema;
  return { async reserve(studentId: string): Promise<void> {
    z.uuid().parse(studentId);
    await db.transaction(async (tx) => {
      // Lock the student even for the first import, so serverless replicas cannot
      // independently grant a free request before the usage row exists.
      const [student] = await tx.select({ id: users.id }).from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id))
        .where(and(eq(users.id, studentId), eq(users.role, "student"), eq(accountAccess.disabled, false))).for("update");
      if (!student) throw new DashboardError("IMPORT_FORBIDDEN", "This student account is unavailable. Sign in again.", 403);
      const now = options.now();
      const [existing] = await tx.select().from(profileImportUsage).where(eq(profileImportUsage.studentId, studentId));
      const expired = !existing || now.getTime() - existing.windowStartedAt.getTime() >= 60 * 60_000;
      if (existing && ((!expired && existing.attempts >= 5) || existing.nextAttemptAt > now)) throw new DashboardError("IMPORT_RATE_LIMITED", "To keep CV import available on the free tier, wait at least a minute between attempts and use at most five imports per hour. You can keep editing manually.", 429);
      const value = { studentId, windowStartedAt: expired ? now : existing.windowStartedAt, attempts: expired ? 1 : existing.attempts + 1, nextAttemptAt: new Date(now.getTime() + 60_000) };
      await tx.insert(profileImportUsage).values(value).onConflictDoUpdate({ target: profileImportUsage.studentId, set: value });
    });
  } };
}
