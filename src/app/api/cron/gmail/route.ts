import { createGmailSchedulerHandler } from "@/lib/gmail/scheduler";
import { syncConnectedGmailBatch } from "@/lib/gmail/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const GET = createGmailSchedulerHandler({ secret: () => process.env.CRON_SECRET, sync: syncConnectedGmailBatch });
