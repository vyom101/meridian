import { processGmailPush } from "@/lib/agents/tracker/server";
import { createGmailPushHandler, createGooglePushVerifier } from "@/lib/gmail/push";

export const runtime = "nodejs";
export const maxDuration = 300;
let handler: ReturnType<typeof createGmailPushHandler> | undefined;

export async function POST(request: Request): Promise<Response> {
  if (!handler) {
    const audience = process.env.GMAIL_PUBSUB_AUDIENCE;
    const serviceAccountEmail = process.env.GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL;
    const subscription = process.env.GMAIL_PUBSUB_SUBSCRIPTION;
    if (!audience || !serviceAccountEmail || !subscription) return Response.json({ error: "TRACKER_NOT_CONFIGURED" }, { status: 503 });
    handler = createGmailPushHandler({ subscription, verify: createGooglePushVerifier({ audience, serviceAccountEmail }), process: processGmailPush });
  }
  return handler(request);
}
