import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { createBrowserCaptureHandlers } from "./http";
import { createBrowserCaptureStore } from "./store";

export const browserCaptureHandlers = createBrowserCaptureHandlers({
  requireSession: requireWorkspaceSession,
  store: () => createBrowserCaptureStore(getDb()),
});
