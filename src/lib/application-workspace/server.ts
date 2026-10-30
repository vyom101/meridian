import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { createResumePdf } from "../resumes/pdf";
import { createApplicationWorkspaceHandlers } from "./http";
import { createApplicationWorkspaceStore } from "./store";
export const applicationWorkspaceHandlers = createApplicationWorkspaceHandlers({ requireSession: requireWorkspaceSession, store: () => createApplicationWorkspaceStore(getDb()), createPdf: createResumePdf });
