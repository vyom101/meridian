import "server-only";
import { getDb } from "../../db/client";
import { processGmailPush, startGmailWatch } from "../agents/tracker/server";
import { TrackerError } from "../agents/tracker/errors";
import { createGmailClient } from "./client";
import { createGmailConnectionService } from "./connection";
import { createGmailConnectionStore } from "./connection-store";
import { decryptGmailRefreshToken, encryptGmailRefreshToken } from "./crypto";
import { assessGmailReadiness } from "./readiness";
import { createPlacementChatModel, readAgentModelConfig } from "../ai/runtime";
import { createGmailReviewModel } from "./review-model";
import { createGmailReviewService } from "./review";
import { createGmailReviewStore } from "./review-store";
import { createGmailResolutionStore } from "./resolution-store";
import { createGmailSuggestionService } from "./suggest";
import { createGmailSuggestionModel } from "./suggest-model";
import { createGmailSuggestionStore } from "./suggest-store";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new TrackerError("GMAIL_CONFIGURATION", "The administrator needs to finish Gmail integration settings.");
  return value;
}
export function gmailConnectionService() {
  const readiness = assessGmailReadiness(process.env);
  return createGmailConnectionService({
    store: createGmailConnectionStore(getDb()),
    client: createGmailClient({ clientId: required("GOOGLE_CLIENT_ID"), clientSecret: required("GOOGLE_CLIENT_SECRET") }),
    encrypt: (token, id) => encryptGmailRefreshToken(token, id, required("GMAIL_TOKEN_ENCRYPTION_KEY")),
    decrypt: (token, id) => decryptGmailRefreshToken(token, id, required("GMAIL_TOKEN_ENCRYPTION_KEY")),
    sync: { process: processGmailPush },
    pushSetupIncomplete: readiness.push.requested && !readiness.push.configured,
    ...(readiness.push.configured ? { startWatch: async (id: string) => { await startGmailWatch(id); } } : {}),
  });
}
export async function reviewFlaggedGmail(studentId: string, messageIds: string[]) {
  const settings=readAgentModelConfig("tracker");
  return createGmailReviewService({
    store:createGmailReviewStore(getDb()),
    client:createGmailClient({clientId:required("GOOGLE_CLIENT_ID"),clientSecret:required("GOOGLE_CLIENT_SECRET")}),
    decrypt:(token,id)=>decryptGmailRefreshToken(token,id,required("GMAIL_TOKEN_ENCRYPTION_KEY")),
    model:createGmailReviewModel(createPlacementChatModel({...settings,apiKey:required(settings.keyName)})),
  }).run(studentId,messageIds);
}
/** Reads up to three flagged emails and proposes the applications they show. Saves nothing. */
export async function suggestGmailApplications(studentId: string, messageIds: string[]) {
  const settings = readAgentModelConfig("tracker");
  const suggestions = createGmailSuggestionStore(getDb());
  return createGmailSuggestionService({
    store: createGmailReviewStore(getDb()),
    client: createGmailClient({ clientId: required("GOOGLE_CLIENT_ID"), clientSecret: required("GOOGLE_CLIENT_SECRET") }),
    decrypt: (token, id) => decryptGmailRefreshToken(token, id, required("GMAIL_TOKEN_ENCRYPTION_KEY")),
    model: createGmailSuggestionModel(createPlacementChatModel({ ...settings, apiKey: required(settings.keyName) })),
    tracked: (id) => suggestions.tracked(id),
  }).run(studentId, messageIds);
}
export async function acceptGmailSuggestion(studentId: string, value: unknown) {
  return createGmailSuggestionStore(getDb()).accept(studentId, value);
}
export async function resolveGmailReview(studentId:string,value:unknown) {
  return createGmailResolutionStore(getDb()).resolve(studentId,value);
}
/**
 * Bounded scheduler entry point. No mailbox identity or email text is logged.
 * The route's function limit is 300s: stop starting mailboxes once less than
 * 60s remain, and hand each one a work budget that leaves a margin for the last
 * AI call. Polling claims share the same persistent throttle as the dashboard.
 */
export async function syncConnectedGmailBatch(limitMs = 290_000) {
  const startedAt = Date.now();
  const store = createGmailConnectionStore(getDb());
  const service = gmailConnectionService();
  const ids = await store.due(10);
  const result = { attempted: 0, checked: 0, pending: 0, failed: 0 };
  for (const id of ids) {
    const remaining = limitMs - (Date.now() - startedAt);
    if (remaining < 60_000) break;
    // A lone mailbox may use the whole run to catch up; several share it.
    const timeBudgetMs = Math.max(1000, Math.min(remaining - 50_000, ids.length > 1 ? 90_000 : 240_000));
    result.attempted++;
    try { await service.poll(id, { timeBudgetMs }); result.checked++; }
    catch (error) {
      if (error instanceof TrackerError && ["GMAIL_BATCH_PENDING", "GMAIL_HISTORY_PENDING", "GMAIL_BUSY"].includes(error.code)) result.pending++;
      else result.failed++;
    }
  }
  return result;
}
