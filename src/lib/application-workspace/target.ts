import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/client";
import { applications } from "../../db/schema";
import { requireWorkspaceSession } from "../auth/server";
import { DashboardError } from "../dashboard/read-model";
import { createApplicationWorkspaceStore } from "./store";

/** Resume generation for a saved application uses the same frozen JD as review/export. */
export async function loadApplicationResumeTarget(studentId: string, jobId: string) {
  z.uuid().parse(studentId); z.uuid().parse(jobId);
  const actor = await requireWorkspaceSession();
  if (actor.role !== "student" || actor.userId !== studentId) throw new DashboardError("WORKSPACE_FORBIDDEN", "Generate a resume from your own student workspace.", 403);
  const db = getDb();
  const [saved] = await db.select({ id: applications.id }).from(applications).where(and(eq(applications.studentId, actor.userId), eq(applications.jobId, jobId))).limit(1);
  if (!saved) return null;
  const { jobSnapshot } = await createApplicationWorkspaceStore(db).read(actor, saved.id);
  return { title: jobSnapshot.title, description: jobSnapshot.description };
}
