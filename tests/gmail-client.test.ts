import { describe, expect, it } from "vitest";
import { encryptGmailRefreshToken, decryptGmailRefreshToken } from "../src/lib/gmail/crypto";
import { createGmailClient, parseGmailMessage } from "../src/lib/gmail/client";

const student = "10000000-0000-4000-8000-000000000001";
const key = Buffer.alloc(32, 7).toString("base64");
const b64 = (value: string) => Buffer.from(value).toString("base64url");
describe("Gmail token protection and transport", () => {
  it("encrypts tokens with randomized authenticated ciphertext bound to the student", () => {
    const value = encryptGmailRefreshToken("refresh-secret", student, key);
    expect(value).not.toContain("refresh-secret");
    expect(value).not.toBe(encryptGmailRefreshToken("refresh-secret", student, key));
    expect(decryptGmailRefreshToken(value, student, key)).toBe("refresh-secret");
    expect(() => decryptGmailRefreshToken(value, "another-account", key)).toThrow();
    expect(() => decryptGmailRefreshToken("plaintext-token", student, key)).toThrow();
    expect(() => decryptGmailRefreshToken(value, student, Buffer.alloc(32, 8).toString("base64"))).toThrow();
  });
  it("reads nested plain text without fetching attachments or following email links", () => {
    const result = parseGmailMessage({ id: "mail-1", threadId: "thread-1", internalDate: "1792411200000", labelIds: ["INBOX"], snippet: "fallback", payload: {
      mimeType: "multipart/alternative", headers: [{ name: "Subject", value: "Assessment" }, { name: "From", value: "hr@acme.example" }],
      parts: [{ mimeType: "text/plain", body: { data: b64("Complete your HackerRank assessment for Developer at Acme.") } },
        { mimeType: "text/html", body: { data: b64("<p>duplicate version</p>") } }, { mimeType: "text/plain", filename: "offer.txt", body: { data: b64("attachment content") } }],
    } });
    expect(result).toMatchObject({ id: "mail-1", threadId: "thread-1", subject: "Assessment", from: "hr@acme.example" });
    expect(result.body).toContain("HackerRank");
    expect(result.body).not.toContain("attachment content");
    expect(result.body).not.toContain("duplicate version");
  });
  it("strips HTML markup when plain text is unavailable and rejects invalid base64", () => {
    const base = { id: "a", threadId: "b", internalDate: "1792411200000", labelIds: ["INBOX"] };
    expect(parseGmailMessage({ ...base, payload: { mimeType: "text/html", body: { data: b64("<p>Interview &amp; schedule</p><script>ignore me</script>") } } }).body).toContain("Interview & schedule");
    expect(() => parseGmailMessage({ ...base, payload: { mimeType: "text/plain", body: { data: "%%%%" } } })).toThrow();
  });
  it.each(["iso-8859-1", "windows-1252"])("decodes MIME text using its declared %s charset", (charset) => {
    const result = parseGmailMessage({ id: "latin-mail", threadId: "thread", internalDate: "1792411200000", payload: {
      mimeType: "multipart/mixed", parts: [{ mimeType: "text/plain", headers: [{ name: "Content-Type", value: `text/plain; charset="${charset}"` }], body: { data: Buffer.from("Send your résumé to Acme.", "latin1").toString("base64url") } }],
    } });
    expect(result.body).toBe("Send your résumé to Acme.");
  });
  it("classifies an unsupported MIME charset as a permanent content error", () => {
    expect(() => parseGmailMessage({ id: "bad-mail", threadId: "thread", internalDate: "1792411200000", payload: {
      mimeType: "text/plain", headers: [{ name: "Content-Type", value: "text/plain; charset=x-unsupported" }], body: { data: b64("body") },
    } })).toThrowError(expect.objectContaining({ code: "GMAIL_UNSUPPORTED_CHARSET" }));
  });
  it("uses fixed OAuth/Gmail endpoints, saved cursor pagination, and full messages", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const replies = [{ access_token: "access-test", expires_in: 3600, token_type: "Bearer" },
      { history: [{ id: "11", messagesAdded: [{ message: { id: "mail-1" } }] }], historyId: "13", nextPageToken: "next" },
      { history: [{ id: "12", messagesAdded: [{ message: { id: "mail-2" } }, { message: { id: "mail-1" } }] }], historyId: "13" },
      { id: "mail-1", threadId: "thread-1", internalDate: "1792411200000", payload: { mimeType: "text/plain", body: { data: b64("content") } } }];
    const client = createGmailClient({ clientId: "client", clientSecret: "secret", fetchImpl: async (url, init) => { seen.push({ url: String(url), init }); return Response.json(replies.shift()); } });
    const mailbox = await client.open("refresh-test");
    expect(await mailbox.history("10")).toEqual({ historyId: "13", messageIds: ["mail-1", "mail-2"] });
    expect((await mailbox.message("mail-1"))?.body).toBe("content");
    expect(seen[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(String(seen[0].init?.body)).toContain("refresh_token=refresh-test");
    expect(seen[1].url).toContain("startHistoryId=10");
    expect(seen[2].url).toContain("pageToken=next");
    expect(seen[3].url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/mail-1?format=full");
    expect(seen.slice(1).every((call) => new Headers(call.init?.headers).get("authorization") === "Bearer access-test")).toBe(true);
  });
  it("distinguishes expired history and deleted messages from provider failures", async () => {
    let call = 0;
    const client = createGmailClient({ clientId: "id", clientSecret: "secret", fetchImpl: async () => call++ === 0 ? Response.json({ access_token: "token" }) : Response.json({}, { status: 404 }) });
    const mailbox = await client.open("refresh");
    await expect(mailbox.history("10")).rejects.toMatchObject({ code: "GMAIL_HISTORY_EXPIRED" });
    expect(await mailbox.message("deleted")).toBeNull();
  });
  it.each([
    { errors: [{ reason: "accessNotConfigured" }] },
    { details: [{ reason: "SERVICE_DISABLED" }] },
  ])("identifies a disabled Gmail API without disclosing Google's response text", async (error) => {
    let call = 0;
    const client = createGmailClient({ clientId: "client", clientSecret: "secret", fetchImpl: async () => call++ === 0 ? Response.json({ access_token: "token" }) : Response.json({ error: { ...error, message: "private provider diagnostics refresh-secret" } }, { status: 403 }) });
    await expect((await client.open("refresh-secret")).profileSnapshot()).rejects.toMatchObject({ code: "GMAIL_API_DISABLED", message: expect.not.stringContaining("refresh-secret") });
  });
  it("distinguishes missing Gmail permission from a disabled API", async () => {
    let call = 0;
    const client = createGmailClient({ clientId: "client", clientSecret: "secret", fetchImpl: async () => call++ === 0 ? Response.json({ access_token: "token" }) : Response.json({ error: { details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } }, { status: 403 }) });
    await expect((await client.open("refresh")).profileSnapshot()).rejects.toMatchObject({ code: "GMAIL_SCOPE_REQUIRED" });
  });
  it.each([401, 429])("returns an actionable safe failure for HTTP %s", async (status) => {
    let call = 0;
    const client = createGmailClient({ clientId: "client", clientSecret: "secret", fetchImpl: async () => call++ === 0 ? Response.json({ access_token: "token" }) : new Response("private diagnostics", { status }) });
    await expect((await client.open("refresh")).profileSnapshot()).rejects.toMatchObject({ code: status === 401 ? "GMAIL_AUTH_EXPIRED" : "GMAIL_RATE_LIMITED" });
  });
  it("identifies Google's HTTP 400 invalid_grant as expired consent without leaking token diagnostics", async () => {
    const client = createGmailClient({ clientId: "client", clientSecret: "secret", fetchImpl: async () => Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked: private-refresh-token" }, { status: 400 }) });
    await expect(client.open("private-refresh-token")).rejects.toMatchObject({ code: "GMAIL_AUTH_EXPIRED", message: expect.stringMatching(/reconnect/i) });
    await expect(client.open("private-refresh-token")).rejects.toMatchObject({ message: expect.not.stringContaining("private-refresh-token") });
  });
  it("keeps an unrecognized OAuth HTTP 400 failure distinct from expired consent", async () => {
    const client = createGmailClient({ clientId: "client", clientSecret: "secret", fetchImpl: async () => Response.json({ error: "unknown_private_error", error_description: "private diagnostics" }, { status: 400 }) });
    await expect(client.open("refresh")).rejects.toMatchObject({ code: "GMAIL_UNAVAILABLE", message: expect.not.stringContaining("private diagnostics") });
  });
  it("fails rather than silently losing changes at a pagination limit", async () => {
    let call = 0;
    const client = createGmailClient({ clientId: "id", clientSecret: "secret", maxHistoryPages: 1, fetchImpl: async () => Response.json(call++ === 0 ? { access_token: "token" } : { nextPageToken: "more", historyId: "11" }) });
    await expect((await client.open("refresh")).history("10")).rejects.toMatchObject({ code: "GMAIL_HISTORY_LIMIT" });
  });
});
