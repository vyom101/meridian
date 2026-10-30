import { applicationWorkspaceHandlers } from "../../../../../../../lib/application-workspace/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) { return applicationWorkspaceHandlers.postReview(request, (await context.params).id); }
