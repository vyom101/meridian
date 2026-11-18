import { describe, expect, it } from "vitest";
import { assessGmailReadiness, describeGmailTracking, describeGmailIssue } from "../src/lib/gmail/readiness";
import type { GmailConnectionStatus } from "../src/lib/gmail/connection";

const base = { GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "private-client-secret", GMAIL_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), GROQ_API_KEY: "private-ai-key", APP_URL: "https://placement.example" };
const push = { GMAIL_PUBSUB_TOPIC: "projects/placement-demo/topics/placement-mail", GMAIL_PUBSUB_SUBSCRIPTION: "projects/placement-demo/subscriptions/placement-mail-push", GMAIL_PUBSUB_AUDIENCE: "https://placement.example/api/agents/tracker", GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL: "gmail-push@placement-demo.iam.gserviceaccount.com" };
const connected: GmailConnectionStatus = { connected: true, emailAddress: "student@example.com", mode: "poll", resyncRequired: false, recentEvents: [] };

describe("Gmail operational readiness", () => {
  it("reports absent settings without contacting a provider or implying delivery works", () => {
    const result = assessGmailReadiness({});
    expect(result.polling.configured).toBe(false);
    expect(result.push).toMatchObject({ requested: false, configured: false });
    expect(result.scheduler).toMatchObject({ credentialConfigured: false, recurringScheduleVerified: false });
    expect(result.liveDeliveryVerified).toBe(false);
    expect(result.polling.missing).toContain("GROQ_API_KEY");
  });
  it("distinguishes a configured polling connection from incomplete push setup", () => {
    const result = assessGmailReadiness({ ...base, GMAIL_PUBSUB_TOPIC: push.GMAIL_PUBSUB_TOPIC });
    expect(result.polling.configured).toBe(true);
    expect(result.push).toMatchObject({ requested: true, configured: false });
    expect(result.push.missing).toContain("GMAIL_PUBSUB_SUBSCRIPTION");
  });
  it("does not promote complete configuration or a scheduler secret into live proof", () => {
    const result = assessGmailReadiness({ ...base, ...push, CRON_SECRET: "private-scheduler-secret-more-than-thirty-two-bytes" });
    expect(result.push.configured).toBe(true);
    expect(result.scheduler).toMatchObject({ credentialConfigured: true, recurringScheduleVerified: false });
    expect(result.liveDeliveryVerified).toBe(false);
    const output = JSON.stringify(result);
    for (const value of [base.GOOGLE_CLIENT_SECRET, base.GROQ_API_KEY, base.GMAIL_TOKEN_ENCRYPTION_KEY, push.GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL]) expect(output).not.toContain(value);
  });
  it.each([
    { GMAIL_PUBSUB_TOPIC: "not-a-topic" },
    { GMAIL_PUBSUB_SUBSCRIPTION: "projects/unrelated/subscriptions/placement-mail-push" },
    { GMAIL_PUBSUB_AUDIENCE: "https://other.example/api/agents/tracker" },
    { GMAIL_PUBSUB_AUDIENCE: "https://placement.example/api/agents/tracker?secret=private" },
    { GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL: "person@example.com" },
    { GMAIL_TOKEN_ENCRYPTION_KEY: "invalid-key" },
    { AI_PROVIDER: "unknown" },
  ])("rejects malformed or inconsistent configuration: %j", (override) => {
    expect(assessGmailReadiness({ ...base, ...push, ...override }).push.configured).toBe(false);
  });
  it("requires the selected provider's key rather than silently using another provider", () => {
    const result = assessGmailReadiness({ ...base, AI_PROVIDER: "openai" });
    expect(result.polling.configured).toBe(false);
    expect(result.polling.missing).toContain("OPENAI_API_KEY");
  });
  it("checks the tracker provider when other agents use DeepSeek", () => {
    expect(assessGmailReadiness({ ...base, AI_PROVIDER: "deepseek", AI_TRACKER_PROVIDER: "groq" }).polling.configured).toBe(true);
    expect(assessGmailReadiness({ ...base, AI_PROVIDER: "deepseek" }).polling.configured).toBe(true);
    expect(assessGmailReadiness({ ...base, AI_PROVIDER: "deepseek", GROQ_API_KEY: undefined, DEEPSEEK_API_KEY: "unused" }).polling.missing).toContain("GROQ_API_KEY");
    expect(assessGmailReadiness({ ...base, AI_PROVIDER: "groq", AI_TRACKER_PROVIDER: "openai" }).polling.missing).toContain("OPENAI_API_KEY");
    expect(assessGmailReadiness({ ...base, AI_PROVIDER: "deepseek", AI_TRACKER_PROVIDER: "groq " }).polling.invalid).toContain("AI_TRACKER_PROVIDER");
  });
  it.each(["GMAIL_TOKEN_ENCRYPTION_KEY", "AI_PROVIDER", "GMAIL_PUBSUB_TOPIC", "GMAIL_PUBSUB_SUBSCRIPTION", "GMAIL_PUBSUB_AUDIENCE", "GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL"])("rejects surrounding whitespace for exact runtime setting %s", (name) => {
    const env: Record<string, string> = { ...base, ...push, AI_PROVIDER: "groq" };
    const report = assessGmailReadiness({ ...env, [name]: env[name] + " " });
    expect(report.push.configured).toBe(false);
    expect(report.push.invalid).toContain(name);
  });
});

describe("truthful Gmail tracking descriptions", () => {
  it("distinguishes classifier failures from a broken Gmail connection and bounds unknown errors", () => {
    expect(describeGmailIssue("TRACKER_RATE_LIMITED")).toMatch(/AI.*limit/i);
    expect(describeGmailIssue("TRACKER_AUTH_FAILED")).toMatch(/administrator.*AI/i);
    expect(describeGmailIssue("TRACKER_INPUT_TOO_LARGE")).toMatch(/message.*limit/i);
    expect(describeGmailIssue("TRACKER_INVALID_OUTPUT")).toMatch(/trouble reading an email/i);
    expect(describeGmailIssue("UNSUPPORTED_CLASSIFICATION")).toMatch(/evidence.*review/i);
    expect(describeGmailIssue("UNSUPPORTED_CLASSIFICATION")).not.toMatch(/reconnect|expired/i);
    expect(describeGmailIssue("INVALID_TRACKER_CLASSIFICATION")).toMatch(/trouble reading an email/i);
    expect(describeGmailIssue("TRACKER_MODEL_FAILED")).toMatch(/classification/i);
    expect(describeGmailIssue("private-provider-details")).not.toContain("private-provider-details");
  });
  const now = new Date("2026-10-23T12:00:00Z");
  it("does not describe an unexpired watch as proven background delivery", () => {
    const text = describeGmailTracking({ ...connected, mode: "push", watchRegistered: true, watchExpiresAt: "2026-10-24T12:00:00Z" }, now);
    expect(text).toMatch(/registered/i);
    expect(text).toMatch(/dashboard/i);
    expect(text).not.toMatch(/notifications enabled|delivery verified|delivery confirmed/i);
  });
  it("describes expired watches and missing watch evidence honestly", () => {
    expect(describeGmailTracking({ ...connected, mode: "push", watchRegistered: true, watchExpiresAt: "2026-10-22T12:00:00Z" }, now)).toMatch(/renewal/i);
    expect(describeGmailTracking({ ...connected, mode: "push", watchRegistered: true }, now)).toMatch(/dashboard is open/i);
    expect(describeGmailTracking(connected, now)).toMatch(/dashboard is open/i);
  });
});
