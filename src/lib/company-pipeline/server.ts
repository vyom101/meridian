import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { createCompanyPipelineHandlers } from "./http";
import { createCompanyPipelineStore } from "./store";

export const companyPipelineHandlers = createCompanyPipelineHandlers({ requireSession: requireWorkspaceSession, store: () => createCompanyPipelineStore(getDb()) });
