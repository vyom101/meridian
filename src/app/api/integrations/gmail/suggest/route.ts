import { createGmailHandlers } from "@/lib/gmail/handlers";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const POST = createGmailHandlers().suggest;
