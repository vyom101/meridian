import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { createCampusHandlers } from "./http";
import { createCampusStore } from "./store";

export const campusHandlers = createCampusHandlers({ requireSession: requireWorkspaceSession, store: () => createCampusStore(getDb()) });
