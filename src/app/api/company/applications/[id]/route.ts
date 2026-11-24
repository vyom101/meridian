import { companyPipelineHandlers } from "../../../../../lib/company-pipeline/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: Request, context: RouteContext<"/api/company/applications/[id]">) {
  return companyPipelineHandlers.patch(request, (await context.params).id);
}
