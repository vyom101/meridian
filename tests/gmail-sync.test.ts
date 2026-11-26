import { describe, expect, it } from "vitest";
import { createGmailSync } from "../src/lib/gmail/sync";
import { createGmailWatchService } from "../src/lib/gmail/watch";
import { TrackerError } from "../src/lib/agents/tracker/errors";
import type { GmailMessage } from "../src/lib/gmail/client";

const studentId = "10000000-0000-4000-8000-000000000001";
const leaseId = "40000000-0000-4000-8000-000000000001";
const message = (id: string): GmailMessage => ({ id, threadId: "thread", receivedAt: new Date("2026-10-19T10:00:00Z"), subject: "Subject", from: "hr@acme.example", body: "Body", labels: ["INBOX"] });
function setup(options: { historyFailure?: boolean; processFailure?: boolean; wrongMailbox?: boolean; max?: number; deleted?: boolean; messageFailure?: string; sentOnly?: boolean } = {}) {
  let cursor = "10", released = 0, resync = false, opened = 0;
  const receipts = new Set<string>(), processed: string[] = [], starts: string[] = [], reviews: string[] = [], reviewReasons: unknown[]=[];
  const store = {
    async claimMailbox(_email: string, notified: string) { return BigInt(notified) <= BigInt(cursor) ? null : { studentId, leaseId, historyId: cursor, emailAddress: "gmail@example.com", encryptedRefreshToken: "encrypted" }; },
    async renewLease() {}, async releaseMailbox() { released++; }, async markResync() { resync = true; },
    async finishMailbox(_student: string, _lease: string, history: string) { cursor = history; },
    async hasReceipt(_student: string, id: string) { return receipts.has(id); },
    async apply(value: unknown) { const event = value as { messageId: string; review?: boolean;reviewReason?:string }; receipts.add(event.messageId); if (event.review) {reviews.push(event.messageId);reviewReasons.push(event.reviewReason);} return { outcome: event.review ? "needs_review" : "ignored", applicationId: null, notification: null, duplicate: false }; },
  };
  const client = { async open(token: string) { opened++; expect(token).toBe("decrypted"); return {
    async profile() { return options.wrongMailbox ? "someone-else@example.com" : "gmail@example.com"; },
    async history(start: string) { starts.push(start); if (options.historyFailure) throw new TrackerError("GMAIL_HISTORY_EXPIRED", "expired"); return { historyId: "20", messageIds: ["mail-1", "mail-2"] }; },
    async message(id: string) { if (options.messageFailure && id === "mail-1") throw new TrackerError(options.messageFailure, "message failed"); return options.deleted ? null : { ...message(id), ...(options.sentOnly ? { labels: ["SENT"] } : {}) }; },
  }; } };
  const tracker = { async processMessage(student: string, lease: string, value: GmailMessage) { expect([student, lease]).toEqual([studentId, leaseId]); if (options.processFailure) throw new Error("model or DB failed"); receipts.add(value.id); processed.push(value.id); return { outcome: "updated", applicationId: null, notification: null, duplicate: false }; } };
  const sync = createGmailSync({ store, client, tracker, decrypt: () => "decrypted", maxMessagesPerRun: options.max });
  return { sync, processed, starts, receipts, reviews,reviewReasons, state: () => ({ cursor, released, resync, opened }) };
}
describe("durable Gmail incremental sync", () => {
  it("starts from the saved cursor, processes messages, advances once, and ignores replay", async () => {
    const state = setup();
    await state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" });
    await state.sync.process({ emailAddress: "gmail@example.com", historyId: "19" });
    expect(state.starts).toEqual(["10"]);
    expect(state.processed).toEqual(["mail-1", "mail-2"]);
    expect(state.state()).toMatchObject({ cursor: "20", opened: 1 });
  });
  it("does not send non-inbox mail to the recruitment classifier", async () => {
    const state = setup({ sentOnly: true });
    await state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" });
    expect(state.processed).toEqual([]);
    expect(state.receipts.size).toBe(2);
    expect(state.state().cursor).toBe("20");
  });
  it("retains the old cursor and releases its lease when model/persistence fails", async () => {
    const state = setup({ processFailure: true });
    await expect(state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" })).rejects.toThrow();
    expect(state.state()).toMatchObject({ cursor: "10", released: 1 });
  });
  it("marks expired history for explicit resync without jumping over missing email", async () => {
    const state = setup({ historyFailure: true });
    await expect(state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" })).rejects.toMatchObject({ code: "GMAIL_HISTORY_EXPIRED" });
    expect(state.state()).toMatchObject({ cursor: "10", resync: true, released: 1 });
  });
  it("makes progress across bounded retries using durable message receipts", async () => {
    const state = setup({ max: 1 });
    await expect(state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" })).rejects.toMatchObject({ code: "GMAIL_BATCH_PENDING" });
    expect(state.state().cursor).toBe("10");
    await state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" });
    // Newest mail goes first, so the second ID is read in the first bounded run.
    expect(state.processed).toEqual(["mail-2", "mail-1"]);
    expect(state.state().cursor).toBe("20");
  });
  it("refuses an OAuth mailbox different from the verified integration mapping", async () => {
    const state = setup({ wrongMailbox: true });
    await expect(state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" })).rejects.toMatchObject({ code: "GMAIL_ACCOUNT_CHANGED" });
    expect(state.starts).toEqual([]);
    expect(state.processed).toEqual([]);
  });
  it("records deleted messages as ignored so they do not block progress", async () => {
    const state = setup({ deleted: true });
    await state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" });
    expect(state.receipts.size).toBe(2);
    expect(state.processed).toEqual([]);
    expect(state.state().cursor).toBe("20");
  });
  it.each(["GMAIL_UNSUPPORTED_CHARSET", "GMAIL_INVALID_MESSAGE", "GMAIL_MESSAGE_LIMIT", "BODY_TOO_LARGE"])("quarantines permanent %s content errors and processes later valid email", async (code) => {
    const state = setup({ messageFailure: code });
    await state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" });
    expect(state.reviews).toEqual(["mail-1"]);
    expect(state.reviewReasons).toEqual([code==="GMAIL_MESSAGE_LIMIT"||code==="BODY_TOO_LARGE"?"message_too_large":"unreadable_message"]);
    expect(state.processed).toEqual(["mail-2"]);
    expect(state.receipts.size).toBe(2);
    expect(state.state().cursor).toBe("20");
  });
  it("retries transient message transport failures without creating a quarantine receipt", async () => {
    const state = setup({ messageFailure: "GMAIL_UNAVAILABLE" });
    await expect(state.sync.process({ emailAddress: "gmail@example.com", historyId: "20" })).rejects.toMatchObject({ code: "GMAIL_UNAVAILABLE" });
    expect(state.receipts.size).toBe(0);
    expect(state.state()).toMatchObject({ cursor: "10", released: 1 });
  });
  it("registers a watch from the verified OAuth identity and preserves reset intent", async () => {
    const saved: unknown[] = [];
    const watch = createGmailWatchService({
      store: { async credentials() { return { studentId, encryptedRefreshToken: "encrypted" }; }, async registerMailbox(value, reset) { saved.push({ value, reset }); } },
      client: { async open() { return { async profile() { return "consented@gmail.com"; }, async watch(topic: string) { expect(topic).toBe("projects/placement/topics/gmail"); return { historyId: "50", expiresAt: new Date("2030-01-01") }; } }; } },
      decrypt: () => "refresh", topic: "projects/placement/topics/gmail",
    });
    await watch.start(studentId);
    await watch.start(studentId, { resetHistory: true });
    expect(saved).toEqual([{ value: { studentId, emailAddress: "consented@gmail.com", historyId: "50", expiresAt: new Date("2030-01-01") }, reset: false }, { value: { studentId, emailAddress: "consented@gmail.com", historyId: "50", expiresAt: new Date("2030-01-01") }, reset: true }]);
  });
});
