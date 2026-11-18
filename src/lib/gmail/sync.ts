import { z } from "zod";
import { TrackerError } from "../agents/tracker/errors";
import type { TrackerService } from "../agents/tracker/service";
import type { TrackerStore } from "../agents/tracker/store";
import type { GmailClient, GmailMessage } from "./client";
import { historyIdSchema, type GmailNotification } from "./push";

type SyncStore = Pick<TrackerStore, "claimMailbox" | "renewLease" | "releaseMailbox" | "finishMailbox" | "markResync" | "hasReceipt" | "apply">;
type Reader = Pick<Awaited<ReturnType<GmailClient["open"]>>, "profile" | "history" | "message">;
export function createGmailSync({ store, client, tracker, decrypt, maxMessagesPerRun = 5, timeBudgetMs = 80_000 }: {
  store: SyncStore; client: { open(token: string): Promise<Reader> }; tracker: Pick<TrackerService, "processMessage">;
  decrypt(token: string, studentId: string): string; maxMessagesPerRun?: number; timeBudgetMs?: number;
}) {
  z.number().int().min(1).max(20).parse(maxMessagesPerRun);
  z.number().int().min(1000).max(240_000).parse(timeBudgetMs);
  return {
    async process(value: GmailNotification): Promise<void> {
      const notification = z.strictObject({ emailAddress: z.email().transform((s) => s.toLowerCase()), historyId: historyIdSchema }).parse(value);
      const claim = await store.claimMailbox(notification.emailAddress, notification.historyId);
      if (!claim) return;
      const startedAt = Date.now();
      try {
        await store.renewLease(claim.studentId, claim.leaseId);
        const mailbox = await client.open(decrypt(claim.encryptedRefreshToken, claim.studentId));
        if (await mailbox.profile() !== claim.emailAddress) throw new TrackerError("GMAIL_ACCOUNT_CHANGED", "The OAuth account does not match the saved mailbox.");
        const history = await mailbox.history(claim.historyId);
        if (BigInt(history.historyId) < BigInt(notification.historyId)) throw new TrackerError("GMAIL_HISTORY_PENDING", "The notified Gmail history is not yet available.");
        const pending: string[] = [];
        let more = false;
        for (const id of history.messageIds) {
          if (await store.hasReceipt(claim.studentId, id)) continue;
          if (pending.length === maxMessagesPerRun) { more = true; break; }
          pending.push(id);
        }
        const messages: GmailMessage[] = [];
        for (const id of pending) {
          await store.renewLease(claim.studentId, claim.leaseId);
          let message: GmailMessage | null;
          try { message = await mailbox.message(id); }
          catch (error) {
            if (!(error instanceof TrackerError) || !["GMAIL_INVALID_MESSAGE", "GMAIL_MESSAGE_LIMIT", "GMAIL_UNSUPPORTED_CHARSET", "BODY_TOO_LARGE"].includes(error.code)) throw error;
            // A permanent content error must not poison every later mailbox update.
            // Preserve its Gmail ID for review and never infer an application stage.
            const reviewReason=["GMAIL_MESSAGE_LIMIT","BODY_TOO_LARGE"].includes(error.code)?"message_too_large":"unreadable_message";
            await store.apply({ studentId: claim.studentId, leaseId: claim.leaseId, messageId: id, threadId: id, receivedAt: new Date(), update: null, review: true, reviewReason });
            continue;
          }
          if (message && message.labels.includes("INBOX") && !message.labels.some((label) => ["SPAM", "TRASH", "DRAFT", "SENT"].includes(label))) messages.push(message);
          else await store.apply({ studentId: claim.studentId, leaseId: claim.leaseId, messageId: id, threadId: id, receivedAt: new Date(), update: null });
        }
        messages.sort((left, right) => left.receivedAt.getTime() - right.receivedAt.getTime());
        for (const message of messages) {
          // Leave room for one more message's AI call (including a short provider wait) inside the function limit.
          if (message !== messages[0] && Date.now() - startedAt > timeBudgetMs) throw new TrackerError("GMAIL_BATCH_PENDING", "More mailbox work remains; retry from the saved cursor.");
          await store.renewLease(claim.studentId, claim.leaseId);
          try { await tracker.processMessage(claim.studentId, claim.leaseId, message); }
          catch(error) {
            // A rejected evidence check is local to this message. Persist its
            // review receipt before continuing; outages and failed saves must
            // still leave the cursor pending for a later successful attempt.
            // A message the AI cannot classify (after its retry) is also local to this
            // message: mark it for review so one odd email cannot block every later one.
            const reviewReason=!(error instanceof TrackerError)?null:error.code==="UNSUPPORTED_CLASSIFICATION"?"unsupported_evidence"
              :error.code==="TRACKER_INPUT_TOO_LARGE"?"message_too_large"
              :["TRACKER_INVALID_OUTPUT","TRACKER_MODEL_INCOMPLETE","TRACKER_MODEL_REFUSED","INVALID_TRACKER_CLASSIFICATION"].includes(error.code)?"ai_unclassified":null;
            if(!reviewReason)throw error;
            await store.apply({studentId:claim.studentId,leaseId:claim.leaseId,messageId:message.id,threadId:message.threadId,receivedAt:message.receivedAt,update:null,review:true,reviewReason});
          }
          if (Date.now() - startedAt > timeBudgetMs) throw new TrackerError("GMAIL_BATCH_PENDING", "More mailbox work remains; retry from the saved cursor.");
        }
        if (more) throw new TrackerError("GMAIL_BATCH_PENDING", "More mailbox work remains; retry from the saved cursor.");
        await store.finishMailbox(claim.studentId, claim.leaseId, history.historyId);
      } catch (error) {
        if (error instanceof TrackerError && ["GMAIL_HISTORY_EXPIRED", "GMAIL_HISTORY_LIMIT"].includes(error.code)) await store.markResync(claim.studentId, claim.leaseId);
        throw error;
      } finally { await store.releaseMailbox(claim.studentId, claim.leaseId); }
    },
  };
}
