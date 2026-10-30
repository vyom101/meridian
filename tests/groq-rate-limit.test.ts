import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
const timing = vi.hoisted(() => ({ now: 1_792_915_200_000, waits: [] as number[] }));
vi.mock("node:timers/promises", async (original) => ({
  ...await original<typeof import("node:timers/promises")>(),
  setTimeout: async (ms: number, _value: unknown, options?: { signal?: AbortSignal }) => {
    if (options?.signal?.aborted) throw Error("aborted");
    timing.waits.push(ms); timing.now += ms;
  },
}));
import { createPlacementChatModel, invokeStructured } from "../src/lib/ai/runtime";
import { createLangChainResumeModel } from "../src/lib/agents/cv-generator/model";
import { target } from "./fixtures/resume";

const answer = z.strictObject({ ok: z.boolean() });
const completion = () => Response.json({ id: "test", object: "chat.completion", created: 1, model: "openai/gpt-oss-20b", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: '{"ok":true}' } }] });
const limited = (headers: Record<string, string>) => Response.json({ error: { code: "rate_limit_exceeded", message: "private-provider-details" } }, { status: 429, headers });
const run = (fetch: typeof globalThis.fetch, maxRateLimitWaitMs = 75_000) => invokeStructured(createPlacementChatModel({ provider: "groq", model: "openai/gpt-oss-20b", apiKey: "test", fetch, maxRateLimitWaitMs }), { schema: answer, name: "test", messages: ["Return ok true"], maxOutputTokens: 32 });

describe("bounded provider-directed Groq waits", () => {
  beforeEach(() => { timing.now = 1_792_915_200_000; timing.waits = []; vi.spyOn(Date, "now").mockImplementation(() => timing.now); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("waits for precise token reset and recovers when a second rounded one-second response is still limited", async () => {
    let calls = 0;
    expect(await run(async () => {
      calls++;
      if (calls === 1) return limited({ "retry-after": "1", "x-ratelimit-reset-tokens": "3.25s" });
      if (calls === 2) return limited({ "retry-after": "1", "x-ratelimit-reset-tokens": "2s" });
      return completion();
    })).toEqual({ ok: true });
    expect(calls).toBe(3);
    expect(timing.waits[0]).toBeGreaterThanOrEqual(3250);
    expect(timing.waits[1]).toBeGreaterThanOrEqual(2000);
    expect(timing.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(75_000);
  });
  it("does not advertise a one-second retry or send more requests when the daily quota is exhausted", async () => {
    let calls = 0;
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", maxRateLimitWaitMs: 75_000,
      fetch: async () => { calls++; return limited({ "retry-after": "1", "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "2h", "x-ratelimit-reset-tokens": "1s" }); } });
    await expect(createLangChainResumeModel(factory).extractKeywords(target)).rejects.toMatchObject({ code: "MODEL_RATE_LIMITED", message: expect.stringContaining("2 hours") });
    expect(calls).toBe(1); expect(timing.waits).toEqual([]);
  });
  it.each([["7.66s", 8], ["2m59.56s", 180], ["250ms", 1]] as const)("uses reset %s in the safe error when automatic waits are disabled", async (reset, seconds) => {
    let calls = 0;
    await expect(run(async () => { calls++; return limited({ "retry-after": "1", "x-ratelimit-reset-tokens": reset }); }, 0)).rejects.toMatchObject({ providerFailure: { reason: "rate_limit", retryAfterSeconds: seconds } });
    expect(calls).toBe(1); expect(timing.waits).toEqual([]);
  });
  it("stops at the total wait budget even if the provider repeatedly supplies retry instructions", async () => {
    let calls = 0;
    await expect(run(async () => { calls++; return limited({ "retry-after": "30" }); })).rejects.toMatchObject({ providerFailure: { reason: "rate_limit" } });
    expect(calls).toBeLessThanOrEqual(4);
    expect(timing.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(75_000);
  });
  it("never retries missing or malformed recovery instructions", async () => {
    let calls = 0;
    await expect(run(async () => { calls++; return limited({ "retry-after": "later", "x-ratelimit-reset-tokens": "private-value" }); })).rejects.toMatchObject({ providerFailure: { reason: "rate_limit" } });
    expect(calls).toBe(1); expect(timing.waits).toEqual([]);
  });
  it("caps repeated immediate-limit responses at four attempts", async () => {
    let calls = 0;
    await expect(run(async () => { calls++; return limited({ "retry-after": "0" }); })).rejects.toMatchObject({ providerFailure: { reason: "rate_limit" } });
    expect(calls).toBe(4); expect(timing.waits).toHaveLength(3);
  });
  it("includes time spent receiving responses in its total deadline", async () => {
    let calls = 0;
    await expect(run(async () => { calls++; timing.now += 76_000; return limited({ "retry-after": "1" }); })).rejects.toMatchObject({ providerFailure: { reason: "rate_limit" } });
    expect(calls).toBe(1); expect(timing.waits).toEqual([]);
  });
  it("does not turn an exhausted daily quota with an unknown reset into a short retry", async () => {
    let calls = 0;
    const failure = await run(async () => { calls++; return limited({ "retry-after": "1", "x-ratelimit-remaining-requests": "0" }); }).catch((error) => error);
    expect(failure.providerFailure).toEqual({ reason: "rate_limit" });
    expect(calls).toBe(1); expect(timing.waits).toEqual([]);
  });
});
