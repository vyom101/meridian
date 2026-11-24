import { adminInvitationHandlers } from "@/lib/admin/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = adminInvitationHandlers.GET;
export const POST = adminInvitationHandlers.POST;
export const DELETE = adminInvitationHandlers.DELETE;
