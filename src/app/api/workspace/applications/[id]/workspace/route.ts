import { applicationWorkspaceHandlers } from "../../../../../../lib/application-workspace/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) { return applicationWorkspaceHandlers.getWorkspace((await context.params).id); }
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) { return applicationWorkspaceHandlers.patchWorkspace(request, (await context.params).id); }
