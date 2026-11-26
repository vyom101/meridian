import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "../src/lib/agents/tracker/errors";
import type { GmailMessage } from "../src/lib/gmail/client";
import { createGmailSync } from "../src/lib/gmail/sync";

const studentId = "10000000-0000-4000-8000-000000000001";
const leaseId = "40000000-0000-4000-8000-000000000001";
const notify = { emailAddress: "gmail@example.com", historyId: "900" };

// A backlog of numbered mails; mail-N arrived N days after the start, so a higher number is newer.
// The Gmail history lists them oldest first, as the real API does.
function backlog(count: number, options: { aiMs?: number; budget?: number; max?: number; batchLookup?: boolean } = {}) {
  let cursor = "10", clock = 0, leaseHeld = false;
  const receipts = new Set<string>(), order: string[] = [], lookups: string[][] = [];
  const ids = Array.from({ length: count }, (_, index) => `mail-${index + 1}`);
  const store = {
    async claimMailbox(_email: string, notified: string) { if (BigInt(notified) <= BigInt(cursor)) return null; leaseHeld = true; return { studentId, leaseId, historyId: cursor, emailAddress: "gmail@example.com", encryptedRefreshToken: "encrypted" }; },
    async renewLease() {}, async releaseMailbox() { leaseHeld = false; }, async markResync() {},
    async finishMailbox(_s: string, _l: string, history: string) { cursor = history; },
    async hasReceipt(_s: string, id: string) { return receipts.has(id); },
    async apply(value: unknown) { receipts.add((value as { messageId: string }).messageId); return { outcome: "ignored", applicationId: null, notification: null, duplicate: false }; },
    ...(options.batchLookup === false ? {} : { async receiptedIds(_s: string, wanted: string[]) { lookups.push(wanted); return new Set(wanted.filter((id) => receipts.has(id))); } }),
  };
  const client = { async open() { return {
    async profile() { return "gmail@example.com"; },
    async history() { return { historyId: "900", messageIds: ids }; },
    async message(id: string): Promise<GmailMessage> { return { id, threadId: id, receivedAt: new Date(Date.UTC(2026, 9, 1) + Number(id.slice(5)) * 86_400_000), subject: "Subject", from: "hr@acme.example", body: "Body", labels: ["INBOX"] }; },
  }; } };
  // Each classification "costs" aiMs of fake wall-clock time.
  const tracker = { async processMessage(_s: string, _l: string, value: GmailMessage) { clock += options.aiMs ?? 3_000; receipts.add(value.id); order.push(value.id); return { outcome: "ignored", applicationId: null, notification: null, duplicate: false }; } };
  const sync = createGmailSync({ store, client, tracker, decrypt: () => "decrypted", maxMessagesPerRun: options.max, timeBudgetMs: options.budget });
  vi.spyOn(Date, "now").mockImplementation(() => 1_000_000 + clock);
  return { sync, order, receipts, lookups, cursor: () => cursor, leaseHeld: () => leaseHeld, ids };
}
/** Runs scheduled passes until the mailbox finishes; returns how many it took. */
async function runUntilDone(state: ReturnType<typeof backlog>, options?: { timeBudgetMs?: number }) {
  for (let runs = 1; runs <= 50; runs++) {
    try { await state.sync.process(notify, options); return runs; }
    catch (error) { if (!(error instanceof TrackerError) || error.code !== "GMAIL_BATCH_PENDING") throw error; }
    expect(state.leaseHeld()).toBe(false);
  }
  throw new Error("The backlog did not finish.");
}

describe("catching up on a large Gmail backlog", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("reads the newest mail in the very first bounded run, ahead of weeks of older mail", async () => {
    const state = backlog(200, { max: 20 });
    await expect(state.sync.process(notify)).rejects.toMatchObject({ code: "GMAIL_BATCH_PENDING" });
    expect(state.order).toHaveLength(20);
    expect(state.order).toContain("mail-200");
    expect(state.order).not.toContain("mail-1");
    // Newest batch of ten first; inside each batch older mail is handled first so stages advance in order.
    expect(state.order).toEqual([...Array.from({ length: 10 }, (_, i) => `mail-${191 + i}`), ...Array.from({ length: 10 }, (_, i) => `mail-${181 + i}`)]);
    expect(state.cursor()).toBe("10");
    expect(state.leaseHeld()).toBe(false);
  });
  it("finishes a backlog across scheduled runs, handling every message exactly once and then advancing the cursor", async () => {
    const state = backlog(200, { aiMs: 3_000, budget: 60_000, max: 100 });
    const runs = await runUntilDone(state);
    // 3s of AI per message and a 60s budget is about 20 messages per run.
    expect(runs).toBeGreaterThan(5);
    expect(runs).toBeLessThanOrEqual(12);
    expect(new Set(state.order).size).toBe(200);
    expect([...state.order].sort()).toEqual([...state.ids].sort());
    expect(state.receipts.size).toBe(200);
    expect(state.cursor()).toBe("900");
  });
  it("lets the scheduler pass a larger budget so one run gets through far more mail", async () => {
    const dashboardRuns = await runUntilDone(backlog(200, { aiMs: 3_000, budget: 60_000, max: 100 }));
    vi.restoreAllMocks();
    const scheduled = backlog(200, { aiMs: 3_000, budget: 60_000, max: 100 });
    const scheduledRuns = await runUntilDone(scheduled, { timeBudgetMs: 240_000 });
    expect(scheduledRuns).toBeLessThan(dashboardRuns);
    expect(scheduledRuns).toBeLessThanOrEqual(3);
    expect(scheduled.cursor()).toBe("900");
  });
  it("looks up existing receipts in one batch, and still works with a store that only checks one at a time", async () => {
    const batched = backlog(30, { max: 100 });
    const runs = await runUntilDone(batched);
    expect(batched.lookups).toHaveLength(runs);
    vi.restoreAllMocks();
    const single = backlog(30, { max: 100, batchLookup: false });
    await runUntilDone(single);
    expect(single.order).toHaveLength(30);
    expect(single.cursor()).toBe("900");
  });
  it("always handles at least one message per run even when the budget is already spent", async () => {
    const state = backlog(3, { aiMs: 10_000, budget: 1_000, max: 100 });
    const runs = await runUntilDone(state);
    expect(runs).toBe(3);
    expect(state.order).toHaveLength(3);
  });
});
