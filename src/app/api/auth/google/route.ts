import { createAuthHandlers } from "@/lib/auth/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createAuthHandlers().google;
