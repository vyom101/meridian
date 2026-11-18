import { createGmailSchedulerHandler } from "@/lib/gmail/scheduler";
import { refreshEmployerBoardsOnSchedule } from "@/lib/jobs/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const GET = createGmailSchedulerHandler({ secret: () => process.env.CRON_SECRET, sync: refreshEmployerBoardsOnSchedule });
