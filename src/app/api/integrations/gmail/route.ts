import { createGmailHandlers } from "@/lib/gmail/handlers";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createGmailHandlers().status;
export const DELETE = createGmailHandlers().disconnect;
