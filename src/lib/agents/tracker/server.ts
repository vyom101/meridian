import "server-only";
import { getDb } from "../../../db/client";
import { createPlacementChatModel, readAgentModelConfig } from "../../ai/runtime";
import { createGmailClient } from "../../gmail/client";
import { decryptGmailRefreshToken } from "../../gmail/crypto";
import type { GmailNotification } from "../../gmail/push";
import { createGmailSync } from "../../gmail/sync";
import { createGmailWatchService } from "../../gmail/watch";
import { TrackerError } from "./errors";
import { createLangChainTrackerModel } from "./model";
import { createTrackerService } from "./service";
import { createTrackerStore } from "./store";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new TrackerError("TRACKER_CONFIGURATION", `Set ${name} to enable Gmail tracking.`);
  return value;
}
function gmailDependencies() {
  const clientId = required("GOOGLE_CLIENT_ID"), clientSecret = required("GOOGLE_CLIENT_SECRET"), encryptionKey = required("GMAIL_TOKEN_ENCRYPTION_KEY");
  return { store: createTrackerStore(getDb()), client: createGmailClient({ clientId, clientSecret }), decrypt: (token: string, studentId: string) => decryptGmailRefreshToken(token, studentId, encryptionKey) };
}
export async function processGmailPush(notification: GmailNotification, options?: { timeBudgetMs?: number }): Promise<void> {
  const settings = readAgentModelConfig("tracker");
  const apiKey = required(settings.keyName);
  const dependencies = gmailDependencies();
  const model = createLangChainTrackerModel(createPlacementChatModel({ ...settings, apiKey }));
  const tracker = createTrackerService({ store: dependencies.store, model });
  await createGmailSync({ ...dependencies, tracker }).process(notification, options);
}
/** Trusted server code only, after saving a consented encrypted refresh token. */
export async function startGmailWatch(studentId: string, options?: { resetHistory?: boolean }) {
  const topic = required("GMAIL_PUBSUB_TOPIC");
  return createGmailWatchService({ ...gmailDependencies(), topic }).start(studentId, options);
}
