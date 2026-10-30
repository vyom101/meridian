import { generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createGooglePushVerifier, createGmailPushHandler } from "../src/lib/gmail/push";

const audience = "https://placement.example/api/agents/tracker";
const serviceAccountEmail = "gmail-push@placement.iam.gserviceaccount.com";
const subscription = "projects/placement/subscriptions/gmail";
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
beforeAll(async () => { keys = await generateKeyPair("RS256"); });
async function token(overrides: Record<string, unknown> = {}, wrongKey = false) {
  const key = wrongKey ? (await generateKeyPair("RS256")).privateKey : keys.privateKey;
  return new SignJWT({ email: serviceAccountEmail, email_verified: true, ...overrides })
    .setProtectedHeader({ alg: "RS256" }).setIssuer("https://accounts.google.com")
    .setAudience(typeof overrides.aud === "string" ? overrides.aud : audience).setSubject("1234")
    .setIssuedAt().setExpirationTime(typeof overrides.exp === "number" ? overrides.exp : "1h").sign(key);
}
function payload(value: unknown = { emailAddress: "Student@Example.com", historyId: "9876543210123456789" }) {
  return { subscription, message: { data: Buffer.from(JSON.stringify(value)).toString("base64"), messageId: "pubsub-1", publishTime: new Date().toISOString() } };
}
function request(value: unknown, bearer = "test") {
  return new Request(audience, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: JSON.stringify(value) });
}
describe("authenticated Gmail push", () => {
  it("verifies a real Google-shaped signature and configured identity", async () => {
    const verify = createGooglePushVerifier({ audience, serviceAccountEmail, key: keys.publicKey });
    await expect(verify(`Bearer ${await token()}`)).resolves.toBeUndefined();
  });
  it.each(["audience", "email", "unverified", "expired", "signature", "missing"])("rejects %s before processing", async (kind) => {
    const verify = createGooglePushVerifier({ audience, serviceAccountEmail, key: keys.publicKey });
    const overrides = kind === "audience" ? { aud: "https://attacker.example" } : kind === "email" ? { email: "other@gmail.com" } : kind === "unverified" ? { email_verified: false } : kind === "expired" ? { exp: 1 } : {};
    await expect(verify(kind === "missing" ? null : `Bearer ${await token(overrides, kind === "signature")}`)).rejects.toMatchObject({ code: "UNAUTHORIZED_PUSH" });
  });
  it("decodes mailbox/history IDs without treating a Pub/Sub ID as an email ID", async () => {
    const calls: unknown[] = [];
    const handler = createGmailPushHandler({ subscription, verify: async () => {}, process: async (value) => { calls.push(value); } });
    expect((await handler(request(payload()))).status).toBe(204);
    expect(calls).toEqual([{ emailAddress: "student@example.com", historyId: "9876543210123456789" }]);
  });
  it.each([
    { ...payload(), subscription: "projects/other/subscriptions/wrong" },
    { ...payload(), message: { data: "%%%%", messageId: "1" } },
    payload({ emailAddress: "student@example.com", historyId: 123 }),
    payload({ emailAddress: "student@example.com", historyId: "1", student_id: "injected" }),
  ])("rejects malformed or untrusted payloads without processing", async (value) => {
    let processed = false;
    const handler = createGmailPushHandler({ subscription, verify: async () => {}, process: async () => { processed = true; } });
    expect((await handler(request(value))).status).toBe(400);
    expect(processed).toBe(false);
  });
  it("returns a retryable error without revealing private operational errors", async () => {
    const handler = createGmailPushHandler({ subscription, verify: async () => {}, process: async () => { throw new Error("private token or query"); } });
    const response = await handler(request(payload()));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private");
  });
  it("rejects oversized push bodies", async () => {
    const handler = createGmailPushHandler({ subscription, verify: async () => {}, process: async () => { throw new Error("must not run"); } });
    expect((await handler(request({ padding: "x".repeat(70_000) }))).status).toBe(413);
  });
});
