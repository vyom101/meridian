import { applicationWorkspaceHandlers } from "../../../../../../../../../lib/application-workspace/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, context: { params: Promise<{ id: string; versionId: string }> }) { const { id, versionId } = await context.params; return applicationWorkspaceHandlers.getPdf(id, versionId); }
