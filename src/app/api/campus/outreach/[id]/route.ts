import { campusHandlers } from "@/lib/campus/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return campusHandlers.patchOutreach(request, (await context.params).id);
}
