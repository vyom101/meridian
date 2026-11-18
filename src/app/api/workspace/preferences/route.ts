import { preferencesHandlers } from "@/lib/preferences/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = preferencesHandlers.get;
export const PUT = preferencesHandlers.put;
