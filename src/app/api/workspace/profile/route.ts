import { workspaceHandlers } from "../../../../lib/workspace/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = workspaceHandlers.getProfile;
export const PUT = workspaceHandlers.putProfile;
