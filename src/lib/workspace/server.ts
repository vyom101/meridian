import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { createWorkspaceHandlers } from "./http";
import { createWorkspaceStore } from "./store";

export const workspaceHandlers = createWorkspaceHandlers({ requireSession: requireWorkspaceSession, store: () => createWorkspaceStore(getDb()) });
