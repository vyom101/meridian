import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createGmailConnectionStore } from "../src/lib/gmail/connection-store";
import { createTrackerStore } from "../src/lib/agents/tracker/store";

const id = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
describe("persistent student Gmail consent", () => {
  let pg: PGlite, store: ReturnType<typeof createGmailConnectionStore>, tracker: ReturnType<typeof createTrackerStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createGmailConnectionStore(db); tracker = createTrackerStore(db);
  });
  beforeEach(async () => {
    await pg.exec("TRUNCATE users CASCADE");
    await pg.query("INSERT INTO users(id, role, full_name, email, college_name) VALUES($1,'student','Student','student@example.com','College'),($2,'company_rep','Company','company@example.com','College')", [id, other]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES($1),($2)", [id, other]);
  });
  afterAll(async () => { await pg?.close(); });
  const connect = async (historyId = "100") => store.connect({ studentId: id, emailAddress: "student@example.com", historyId, encryptedRefreshToken: "encrypted-envelope", connectionVersion: await store.prepareConsent(id) });

  it("commits the encrypted token and polling cursor together without fabricating a push watch", async () => {
    await connect();
    const status = await store.status(id);
    expect(status).toMatchObject({ connected: true, mode: "poll", emailAddress: "student@example.com", watchExpiresAt: null });
    expect(JSON.stringify(status)).not.toContain("encrypted-envelope");
    expect((await pg.query("SELECT history_id,watch_expires_at,sync_mode FROM agent_runtime.gmail_mailboxes")).rows).toEqual([{ history_id: "100", watch_expires_at: null, sync_mode: "poll" }]);
  });

  it("preserves pending history on reconnect and requires an explicit disconnect for expired history", async () => {
    await connect(); await connect("200");
    expect((await pg.query("SELECT history_id FROM agent_runtime.gmail_mailboxes")).rows[0]).toMatchObject({ history_id: "100" });
    await pg.query("UPDATE agent_runtime.gmail_mailboxes SET resync_required=true");
    await expect(connect("300")).rejects.toMatchObject({ code: "GMAIL_RESYNC_REQUIRED" });
    await store.disconnect(id); await connect("300");
    expect((await pg.query("SELECT history_id FROM agent_runtime.gmail_mailboxes")).rows[0]).toMatchObject({ history_id: "300" });
  });

  it("reports only a registered watch rather than claiming proven background delivery", async () => {
    await connect();
    await pg.query("UPDATE agent_runtime.gmail_mailboxes SET sync_mode='push', watch_expires_at=$1", [new Date(Date.now() + 86_400_000)]);
    expect(await store.status(id)).toMatchObject({ watchRegistered: true });
    expect(await store.status(id)).not.toHaveProperty("backgroundActive");
    await pg.query("UPDATE agent_runtime.gmail_mailboxes SET watch_expires_at=$1", [new Date(Date.now() - 1000)]);
    expect(await store.status(id)).toMatchObject({ watchRegistered: false });
    await pg.query("UPDATE agent_runtime.gmail_mailboxes SET watch_expires_at=$1, resync_required=true", [new Date(Date.now() + 86_400_000)]);
    expect(await store.status(id)).toMatchObject({ watchRegistered: false });
  });

  it("removes the token and lease on disconnect so an in-flight worker cannot commit", async () => {
    await connect();
    const lease = await tracker.claimMailbox("student@example.com", "110");
    await store.disconnect(id);
    expect(await store.status(id)).toMatchObject({ connected: false, emailAddress: null });
    expect((await pg.query("SELECT gmail_oauth_refresh_token FROM users WHERE id=$1", [id])).rows[0]).toEqual({ gmail_oauth_refresh_token: null });
    await expect(tracker.apply({ studentId: id, leaseId: lease!.leaseId, messageId: "late", threadId: "thread", receivedAt: new Date(), update: null })).rejects.toMatchObject({ code: "GMAIL_LEASE_LOST" });
    expect((await pg.query("SELECT * FROM agent_runtime.gmail_receipts")).rows).toHaveLength(0);
  });

  it("rate-limits repeated polls in persistent storage and skips disabled accounts in background work", async () => {
    await connect();
    expect(await store.reservePoll(id)).toBe(true);
    expect(await store.reservePoll(id)).toBe(false);
    await pg.query("UPDATE agent_runtime.gmail_mailboxes SET next_poll_at=null");
    expect(await store.due()).toEqual([id]);
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [id]);
    expect(await store.due()).toEqual([]);
    await expect(store.credentials(id)).rejects.toMatchObject({ code: "GMAIL_NOT_CONNECTED" });
  });

  it("moves the last-checked time when a batch stops early, but not for a real failure", async () => {
    await connect();
    const checkedAt = async () => (await pg.query<{ t: Date | null }>("SELECT last_checked_at AS t FROM agent_runtime.gmail_mailboxes")).rows[0].t;
    expect(await checkedAt()).toBeNull();
    await store.failed(id, "TRACKER_MODEL_FAILED");
    expect(await checkedAt()).toBeNull();
    await store.failed(id, "GMAIL_BATCH_PENDING");
    expect(Date.now() - (await checkedAt())!.getTime()).toBeLessThan(60_000);
    expect(await store.status(id)).toMatchObject({ lastErrorCode: "GMAIL_BATCH_PENDING" });
  });

  it("answers which Gmail IDs already have a receipt in one query", async () => {
    await connect();
    expect(await tracker.receiptedIds(id, [])).toEqual(new Set());
    const lease = await tracker.claimMailbox("student@example.com", "110");
    await tracker.apply({ studentId: id, leaseId: lease!.leaseId, messageId: "seen", threadId: "t", receivedAt: new Date(), update: null });
    expect(await tracker.receiptedIds(id, ["seen", "unseen"])).toEqual(new Set(["seen"]));
    expect(await tracker.receiptedIds(other, ["seen"])).toEqual(new Set());
  });

  it.each(["GMAIL_AUTH_EXPIRED", "GMAIL_SCOPE_REQUIRED", "GMAIL_TOKEN_INVALID", "GMAIL_ACCOUNT_CHANGED"])("pauses %s until fresh consent without losing pending history", async (code) => {
    await connect();
    await store.failed(id, code);
    expect(await store.due()).toEqual([]);
    await expect(store.credentials(id)).rejects.toMatchObject({ code });
    await expect(tracker.credentials(id)).rejects.toMatchObject({ code });
    await expect(tracker.claimMailbox("student@example.com", "110")).rejects.toMatchObject({ code });
    expect((await pg.query("SELECT history_id FROM agent_runtime.gmail_mailboxes WHERE student_id=$1", [id])).rows).toEqual([{ history_id: "100" }]);
    expect((await pg.query("SELECT gmail_oauth_refresh_token FROM users WHERE id=$1", [id])).rows).toEqual([{ gmail_oauth_refresh_token: "encrypted-envelope" }]);
    expect((await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM agent_runtime.gmail_receipts")).rows[0].n).toBe(0);
    await connect("200");
    expect(await store.status(id)).toMatchObject({ connected: true, lastErrorCode: null });
    expect(await store.due()).toEqual([id]);
    expect((await pg.query("SELECT history_id FROM agent_runtime.gmail_mailboxes WHERE student_id=$1", [id])).rows).toEqual([{ history_id: "100" }]);
    expect(await store.credentials(id)).toMatchObject({ encryptedRefreshToken: "encrypted-envelope" });
  });

  it("refuses a foreign mailbox or company role without storing its token", async () => {
    await expect(store.connect({ studentId: id, emailAddress: "foreign@example.com", historyId: "100", encryptedRefreshToken: "foreign", connectionVersion: await store.prepareConsent(id) })).rejects.toMatchObject({ code: "GMAIL_ACCOUNT_CHANGED" });
    await expect(store.connect({ studentId: other, emailAddress: "company@example.com", historyId: "100", encryptedRefreshToken: "foreign", connectionVersion: 1 })).rejects.toMatchObject({ code: "GMAIL_ACCOUNT_CHANGED" });
    expect((await pg.query("SELECT * FROM agent_runtime.gmail_mailboxes")).rows).toHaveLength(0);
  });

  it("rejects connection consent and push-worker updates after account disablement", async () => {
    await connect();
    const lease = await tracker.claimMailbox("student@example.com", "110");
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [id]);
    await expect(connect()).rejects.toMatchObject({ code: "GMAIL_FORBIDDEN" });
    await expect(tracker.credentials(id)).rejects.toMatchObject({ code: "GMAIL_NOT_CONNECTED" });
    await expect(tracker.renewLease(id, lease!.leaseId)).rejects.toMatchObject({ code: "GMAIL_LEASE_LOST" });
    await expect(tracker.apply({ studentId: id, leaseId: lease!.leaseId, messageId: "disabled", threadId: "thread", receivedAt: new Date(), update: null })).rejects.toMatchObject({ code: "FORBIDDEN_TRACKER_UPDATE" });
    await tracker.releaseMailbox(id, lease!.leaseId);
    await expect(tracker.claimMailbox("student@example.com", "110")).rejects.toMatchObject({ code: "GMAIL_NOT_CONNECTED" });
  });

  it("fences an outstanding consent callback when the student disconnects", async () => {
    const version = await store.prepareConsent(id);
    await store.disconnect(id);
    await expect(store.connect({ studentId: id, emailAddress: "student@example.com", historyId: "100", encryptedRefreshToken: "old-consent", connectionVersion: version })).rejects.toMatchObject({ code: "GMAIL_OAUTH_STATE" });
    expect(await store.status(id)).toMatchObject({ connected: false });
  });

  it("keeps safe tracker failure categories without saving arbitrary provider details", async () => {
    await connect();
    for (const code of ["TRACKER_RATE_LIMITED", "TRACKER_AUTH_FAILED", "TRACKER_INPUT_TOO_LARGE", "TRACKER_INVALID_OUTPUT", "TRACKER_MODEL_FAILED", "TRACKER_MODEL_INCOMPLETE", "TRACKER_MODEL_REFUSED", "UNSUPPORTED_CLASSIFICATION", "INVALID_TRACKER_CLASSIFICATION"]) {
      await store.failed(id, code);
      expect((await store.status(id)).lastErrorCode).toBe(code);
    }
    await store.failed(id, "private-provider-email-details");
    expect((await store.status(id)).lastErrorCode).toBe("GMAIL_UNAVAILABLE");
    expect((await pg.query("SELECT history_id FROM agent_runtime.gmail_mailboxes")).rows[0]).toEqual({ history_id: "100" });
    expect((await pg.query("SELECT count(*)::int AS count FROM agent_runtime.gmail_receipts")).rows[0]).toEqual({ count: 0 });
  });
  it("returns only this student's review references, without fetching message contents",async()=>{
    await connect();
    await pg.query("INSERT INTO agent_runtime.gmail_receipts(student_id,message_id,thread_id,received_at,outcome) VALUES($1,'own','aabbcc',now(),'needs_review'),($2,'foreign','ddeeff',now(),'needs_review')",[id,other]);
    const status=await store.status(id);
    expect(status.recentEvents).toHaveLength(1);
    expect(status.recentEvents[0]).toMatchObject({messageId:"own",threadId:"aabbcc",notification:null});
    expect(JSON.stringify(status)).not.toContain("ddeeff");
  });
});
