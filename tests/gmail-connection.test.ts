import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { beginGmailConsent, exchangeGmailCode, GMAIL_ATTEMPT_COOKIE, readGmailAttempt } from "../src/lib/gmail/oauth";
import { createGmailConnectionService, type GmailConnectionStore } from "../src/lib/gmail/connection";
import { createGmailHandlers } from "../src/lib/gmail/handlers";
import { decryptGmailRefreshToken } from "../src/lib/gmail/crypto";
import type { WorkspaceAccount } from "../src/lib/auth/types";
import { TrackerError } from "../src/lib/agents/tracker/errors";

const config = { appUrl: "http://127.0.0.1:3000", clientId: "client", clientSecret: "secret", sessionSecret: "a-long-session-secret-over-thirty-two-bytes" };
const studentId = "10000000-0000-4000-8000-000000000001";
const account: WorkspaceAccount = { userId: studentId, role: "student", email: "student@example.com", collegeName: "College", companyId: null, fullName: "Student", profileComplete: true, collegeSharing: false };
const key = Buffer.alloc(32, 7).toString("base64");
const scope = "https://www.googleapis.com/auth/gmail.readonly";
const sessionToken = "signed-existing-session";

describe("separate read-only Gmail consent", () => {
  it("uses the registered callback, offline consent and a distinct session-bound purpose", async () => {
    const attempt = await beginGmailConsent(config, { studentId, sessionToken, email: account.email, connectionVersion: 1 });
    const url = new URL(attempt.url);
    expect(url.searchParams.get("redirect_uri")).toBe(`${config.appUrl}/api/auth/callback`);
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(["openid", "email", scope]);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const state = url.searchParams.get("state")!;
    expect(state).toMatch(/^gmail\.[A-Za-z0-9_-]{43}$/);
    const read = await readGmailAttempt(attempt.cookie, state, sessionToken, config);
    expect(read.studentId).toBe(studentId);
    await expect(readGmailAttempt(attempt.cookie, state, "another-session", config)).rejects.toMatchObject({ code: "GMAIL_OAUTH_STATE" });
    await expect(readGmailAttempt(attempt.cookie, `gmail.${"x".repeat(43)}`, sessionToken, config)).rejects.toMatchObject({ code: "GMAIL_OAUTH_STATE" });
  });

  it.each([
    { access_token: "access", id_token: "identity", scope, token_type: "Bearer" },
    { access_token: "access", refresh_token: "refresh", id_token: "identity", scope: "openid email", token_type: "Bearer" },
    { access_token: "access", refresh_token: "refresh", id_token: "identity", scope, token_type: "unsupported" },
  ])("rejects a missing refresh token or read-only scope before persistence", async (payload) => {
    await expect(exchangeGmailCode("code", "v".repeat(43), config, async () => Response.json(payload))).rejects.toMatchObject({ code: "GMAIL_CONSENT_INCOMPLETE" });
  });

  it("never places tokens in the authorization URL and sends PKCE only to Google", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      expect(String(_url)).toBe("https://oauth2.googleapis.com/token");
      expect(new URLSearchParams(String(options?.body)).get("code_verifier")).toBe("v".repeat(43));
      expect(options?.redirect).toBe("error");
      return Response.json({ access_token: "access", refresh_token: "refresh", id_token: "identity", scope, token_type: "Bearer" });
    });
    expect(await exchangeGmailCode("code", "v".repeat(43), config, fetcher)).toMatchObject({ refreshToken: "refresh", idToken: "identity" });
  });
});

function serviceFixture(mailboxEmail = account.email) {
  const connect = vi.fn<GmailConnectionStore["connect"]>().mockResolvedValue(undefined), disconnect = vi.fn<GmailConnectionStore["disconnect"]>().mockResolvedValue(undefined), sync = vi.fn(async () => {});
  const status = vi.fn<GmailConnectionStore["status"]>().mockResolvedValue({ connected: true, emailAddress: account.email, mode: "poll", resyncRequired: false, recentEvents: [] });
  const store = { connect, disconnect, status, prepareConsent: vi.fn(async () => 1), credentials: vi.fn(async () => ({ encryptedRefreshToken: "encrypted", emailAddress: account.email })), reservePoll: vi.fn(async () => true), checked: vi.fn<GmailConnectionStore["checked"]>().mockResolvedValue(undefined), failed: vi.fn<GmailConnectionStore["failed"]>().mockResolvedValue(undefined) };
  const client = { open: vi.fn(async () => ({ profileSnapshot: async () => ({ emailAddress: mailboxEmail, historyId: "100" }) })) };
  const service = createGmailConnectionService({ store, client, encrypt: () => "encrypted-saved-token", decrypt: () => "refresh", sync: { process: sync } });
  return { service, store, sync, client };
}

describe("Gmail connection and polling boundaries", () => {
  it.each(["GMAIL_BATCH_PENDING","GMAIL_BUSY","GMAIL_HISTORY_PENDING","TRACKER_RATE_LIMITED"])("returns fresh progress rather than an HTTP failure for %s",async(code)=>{
    const f=serviceFixture();
    f.sync.mockRejectedValue(new TrackerError(code,"Internal progress"));
    f.store.status.mockResolvedValue({connected:true,emailAddress:account.email,mode:"poll",resyncRequired:false,lastErrorCode:code,recentEvents:[{messageId:"reviewed",outcome:"needs_review",notification:"Review the email",applicationId:null,createdAt:new Date().toISOString()}]});
    const handlers=createGmailHandlers({config:()=>config,requireSession:async()=>account,service:()=>f.service});
    const response=await handlers.sync(new Request(`${config.appUrl}/api/integrations/gmail/sync`,{method:"POST",headers:{origin:config.appUrl}}));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({syncPending:true,throttled:false,lastErrorCode:code,recentEvents:[{messageId:"reviewed"}]});
    expect(f.store.checked).not.toHaveBeenCalled();
    expect(f.store.failed).toHaveBeenCalledWith(studentId,code);
  });
  it("still returns a failed request for actual classification errors",async()=>{
    const f=serviceFixture();f.sync.mockRejectedValue(new TrackerError("TRACKER_AUTH_FAILED","AI provider credentials rejected"));
    const handlers=createGmailHandlers({config:()=>config,requireSession:async()=>account,service:()=>f.service});
    const response=await handlers.sync(new Request(`${config.appUrl}/api/integrations/gmail/sync`,{method:"POST",headers:{origin:config.appUrl}}));
    expect(response.status).toBe(502);expect(await response.json()).toMatchObject({error:{code:"TRACKER_AUTH_FAILED"}});
  });
  it("preserves a pending batch as a retryable result for the scheduler and push paths",async()=>{
    const f=serviceFixture();f.sync.mockRejectedValue(new TrackerError("GMAIL_BATCH_PENDING","More work remains"));
    await expect(f.service.poll(studentId)).rejects.toMatchObject({code:"GMAIL_BATCH_PENDING"});
  });
  it("retains polling and reports partial push setup without trying an unusable watch", async () => {
    const f = serviceFixture();
    const startWatch = vi.fn(async () => {});
    const service = createGmailConnectionService({ store: f.store, client: f.client, encrypt: () => "encrypted", decrypt: () => "refresh", sync: { process: f.sync }, startWatch, pushSetupIncomplete: true });
    expect(await service.status(studentId)).toMatchObject({ connected: true, lastErrorCode: "GMAIL_WATCH_UNAVAILABLE" });
    expect(f.client.open).not.toHaveBeenCalled();
    const result = await service.connect(account, { email: account.email, refreshToken: "refresh", connectionVersion: 1 });
    expect(result).toMatchObject({ mode: "poll", pushSetupPending: true });
    await service.poll(studentId);
    expect(startWatch).not.toHaveBeenCalled();
    expect(f.sync).toHaveBeenCalledTimes(1);
  });
  it("requires the verified Google identity and Gmail mailbox to belong to the signed-in student", async () => {
    const f = serviceFixture("other@example.com");
    await expect(f.service.connect(account, { email: account.email, refreshToken: "refresh", connectionVersion: 1 })).rejects.toMatchObject({ code: "GMAIL_ACCOUNT_CHANGED" });
    expect(f.store.connect).not.toHaveBeenCalled();
    await expect(f.service.connect(account, { email: "other@example.com", refreshToken: "refresh", connectionVersion: 1 })).rejects.toMatchObject({ code: "GMAIL_ACCOUNT_CHANGED" });
  });

  it("stores an encrypted token with a future-only baseline and an honest polling mode", async () => {
    const f = serviceFixture();
    const { encryptGmailRefreshToken } = await import("../src/lib/gmail/crypto");
    const service = createGmailConnectionService({ store: f.store, client: f.client, encrypt: (token, id) => encryptGmailRefreshToken(token, id, key), decrypt: () => "refresh", sync: { process: f.sync } });
    await service.connect(account, { email: account.email, refreshToken: "refresh", connectionVersion: 1 });
    const saved = f.store.connect.mock.calls[0][0] as { encryptedRefreshToken: string; studentId: string; historyId: string; emailAddress: string };
    expect(saved).toMatchObject({ studentId, historyId: "100", emailAddress: account.email });
    expect(saved.encryptedRefreshToken).not.toContain("refresh");
    expect(decryptGmailRefreshToken(saved.encryptedRefreshToken, studentId, key)).toBe("refresh");
    expect(f.sync).not.toHaveBeenCalled();
  });

  it("polls from the saved mailbox through the existing idempotent incremental sync", async () => {
    const f = serviceFixture();
    await f.service.poll(studentId);
    expect(f.sync).toHaveBeenCalledWith({ emailAddress: account.email, historyId: "100" }, undefined);
    expect(f.store.checked).toHaveBeenCalledWith(studentId);
    f.store.reservePoll.mockResolvedValue(false);
    await f.service.poll(studentId);
    expect(f.sync).toHaveBeenCalledTimes(1);
  });

  it("blocks another Google account during callback before exchanging the code", async () => {
    const f = serviceFixture();
    const attempt = await beginGmailConsent(config, { studentId, sessionToken, email: account.email, connectionVersion: 1 });
    const exchange = vi.fn();
    const handlers = createGmailHandlers({ config: () => config, requireSession: async () => ({ ...account, userId: "10000000-0000-4000-8000-000000000002" }), service: () => f.service, exchangeCode: exchange });
    const state = new URL(attempt.url).searchParams.get("state")!;
    const response = await handlers.callback(new Request(`${config.appUrl}/api/auth/callback?state=${state}&code=code`, { headers: { cookie: `placement_session=${sessionToken}; ${GMAIL_ATTEMPT_COOKIE}=${attempt.cookie}` } }));
    expect(response.headers.get("location")).toContain("gmail=account_changed");
    expect(exchange).not.toHaveBeenCalled();
    expect(response.headers.get("set-cookie")).not.toContain("refresh");
  });

  it("rejects cross-site connection and disconnect actions, and rejects non-students", async () => {
    const f = serviceFixture();
    const handlers = createGmailHandlers({ config: () => config, requireSession: async () => account, service: () => f.service });
    const bad = new Request(`${config.appUrl}/api/integrations/gmail`, { method: "POST", headers: { origin: "https://evil.example", cookie: `placement_session=${sessionToken}` } });
    expect((await handlers.connect(bad)).status).toBe(403);
    expect((await handlers.disconnect(bad)).status).toBe(403);
    expect(f.store.disconnect).not.toHaveBeenCalled();
    const company = createGmailHandlers({ config: () => config, requireSession: async () => ({ ...account, role: "company" }), service: () => f.service });
    expect((await company.status()).status).toBe(403);
  });
  it("shows an actionable disabled-API result without exposing provider diagnostics", async () => {
    const f = serviceFixture();
    f.client.open.mockRejectedValue(new TrackerError("GMAIL_API_DISABLED", "private provider text"));
    const attempt = await beginGmailConsent(config, { studentId, sessionToken, email: account.email, connectionVersion: 1 });
    const state = new URL(attempt.url).searchParams.get("state")!;
    const handlers = createGmailHandlers({ config: () => config, requireSession: async () => account, service: () => f.service, exchangeCode: async () => ({ refreshToken: "refresh", idToken: "identity" }), verifyIdentity: async () => ({ subject: "google", email: account.email, fullName: "Student" }) });
    const response = await handlers.callback(new Request(`${config.appUrl}/api/auth/callback?state=${state}&code=private-code`, { headers: { cookie: `placement_session=${sessionToken}; ${GMAIL_ATTEMPT_COOKIE}=${attempt.cookie}` } }));
    expect(response.headers.get("location")).toContain("gmail=api_disabled");
    expect(response.headers.get("location")).not.toContain("private");
    expect(f.store.connect).not.toHaveBeenCalled();
  });
});
