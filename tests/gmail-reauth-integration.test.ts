import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createGmailClient } from "../src/lib/gmail/client";
import { createGmailConnectionService } from "../src/lib/gmail/connection";
import { createGmailConnectionStore } from "../src/lib/gmail/connection-store";
import { createGmailSync } from "../src/lib/gmail/sync";
import { createTrackerStore } from "../src/lib/agents/tracker/store";

it("recovers an expired Google grant through fresh consent without resetting history or another account", async () => {
  const pg = await PGlite.create({ extensions: { vector } });
  try {
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    const studentId = "10000000-0000-4000-8000-000000000001", otherId = "10000000-0000-4000-8000-000000000002";
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name) VALUES($1,'student','Student','student@example.com','College'),($2,'student','Other','other@example.com','Other College')", [studentId, otherId]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES($1),($2)", [studentId, otherId]);
    const store = createGmailConnectionStore(db);
    await store.connect({ studentId, emailAddress: "student@example.com", historyId: "100", encryptedRefreshToken: "revoked-refresh", connectionVersion: await store.prepareConsent(studentId) });
    await store.connect({ studentId: otherId, emailAddress: "other@example.com", historyId: "500", encryptedRefreshToken: "other-refresh", connectionVersion: await store.prepareConsent(otherId) });
    await pg.query("INSERT INTO agent_runtime.gmail_receipts(student_id,message_id,thread_id,received_at,outcome) VALUES($1,'earlier-mail','earlier-thread',now(),'needs_review')", [studentId]);
    const otherBefore = (await pg.query("SELECT * FROM agent_runtime.gmail_mailboxes WHERE student_id=$1", [otherId])).rows;
    const calls: string[] = [];
    const client = createGmailClient({ clientId: "synthetic-client", clientSecret: "synthetic-secret", fetchImpl: async (input, init) => {
      const url = new URL(String(input)); calls.push(url.href);
      if (url.href === "https://oauth2.googleapis.com/token") {
        const token = new URLSearchParams(String(init?.body)).get("refresh_token");
        if (token === "revoked-refresh") return Response.json({ error: "invalid_grant", error_description: "Expired private diagnostics" }, { status: 400 });
        expect(token).toBe("fresh-refresh");
        return Response.json({ access_token: "synthetic-access" });
      }
      if (url.pathname.endsWith("/profile")) return Response.json({ emailAddress: "student@example.com", historyId: "200" });
      if (url.pathname.endsWith("/history")) {
        expect(url.searchParams.get("startHistoryId")).toBe("100");
        return Response.json({ historyId: "200", history: [] });
      }
      throw new Error("No message reads are needed for this recovery test.");
    } });
    const sync = createGmailSync({ store: createTrackerStore(db), client, decrypt: (token) => token, tracker: { processMessage: async () => { throw new Error("No AI classification should run."); } } });
    const service = createGmailConnectionService({ store, client, decrypt: (token) => token, encrypt: (token) => token, sync });
    await expect(service.poll(studentId)).rejects.toMatchObject({ code: "GMAIL_AUTH_EXPIRED" });
    expect(await store.status(studentId)).toMatchObject({ connected: true, lastErrorCode: "GMAIL_AUTH_EXPIRED", lastCheckedAt: null });
    expect(await store.due()).toEqual([otherId]);
    await expect(service.poll(studentId)).rejects.toMatchObject({ code: "GMAIL_AUTH_EXPIRED" });
    expect(calls).toEqual(["https://oauth2.googleapis.com/token"]);
    await service.connect({ userId: studentId, email: "student@example.com", role: "student", collegeName: "College", fullName: "Student", companyId: null, profileComplete: true, collegeSharing: false }, { email: "student@example.com", refreshToken: "fresh-refresh", connectionVersion: await store.prepareConsent(studentId) });
    expect((await pg.query("SELECT history_id FROM agent_runtime.gmail_mailboxes WHERE student_id=$1", [studentId])).rows).toEqual([{ history_id: "100" }]);
    expect(await service.poll(studentId)).toMatchObject({ connected: true, lastErrorCode: null, throttled: false });
    expect((await pg.query("SELECT history_id FROM agent_runtime.gmail_mailboxes WHERE student_id=$1", [studentId])).rows).toEqual([{ history_id: "200" }]);
    expect((await pg.query("SELECT message_id FROM agent_runtime.gmail_receipts WHERE student_id=$1", [studentId])).rows).toEqual([{ message_id: "earlier-mail" }]);
    expect((await pg.query("SELECT * FROM agent_runtime.gmail_mailboxes WHERE student_id=$1", [otherId])).rows).toEqual(otherBefore);
  } finally { await pg.close(); }
});
