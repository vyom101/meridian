import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { createPreferencesHandlers } from "./http";
import { createPreferencesStore } from "./store";
import { DashboardError } from "../dashboard/read-model";
import type { CareerPreferences } from "./schema";

export const preferencesHandlers = createPreferencesHandlers({ requireSession: requireWorkspaceSession, store: () => createPreferencesStore(getDb()) });

/** For the assistant: the signed-in student may only update their own preferences. */
export async function saveOwnPreferences(studentId: string, value: CareerPreferences) {
  const actor = await requireWorkspaceSession();
  if (actor.role !== "student" || actor.userId !== studentId) throw new DashboardError("COMMAND_FORBIDDEN", "Update preferences from your own student dashboard.", 403);
  return createPreferencesStore(getDb()).write(studentId, value);
}
