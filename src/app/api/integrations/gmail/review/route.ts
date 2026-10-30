import { createGmailHandlers } from "@/lib/gmail/handlers";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;
export const POST = createGmailHandlers().review;
