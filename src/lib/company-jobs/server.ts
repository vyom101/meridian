import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { createCompanyJobHandlers } from "./http";
import { createCompanyJobsStore } from "./store";

export const companyJobHandlers = createCompanyJobHandlers({ requireSession: requireWorkspaceSession, store: () => createCompanyJobsStore(getDb()) });
