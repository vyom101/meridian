import { companyJobHandlers } from "../../../../lib/company-jobs/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = companyJobHandlers.get;
export const POST = companyJobHandlers.post;
