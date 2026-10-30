import { companyJobHandlers } from "../../../../../lib/company-jobs/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: Request, context: RouteContext<"/api/company/jobs/[id]">) {
  return companyJobHandlers.patch(request, (await context.params).id);
}
