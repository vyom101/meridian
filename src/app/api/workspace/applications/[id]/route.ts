import { workspaceHandlers } from "../../../../../lib/workspace/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return workspaceHandlers.patchApplication(request, (await context.params).id);
}
