import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createPlacementChatModel, invokeStructured } from "../src/lib/ai/runtime";
import { createLangChainResumeModel } from "../src/lib/agents/cv-generator/model";
import { profile, repositories, studentId, target, validModelResume } from "./fixtures/resume";
import * as runtime from "../src/lib/ai/runtime";

function completion(content: unknown, finishReason = "stop", toolCalls?: unknown[]) {
  return { id: "test-completion", object: "chat.completion", created: 1, model: "openai/gpt-oss-20b", choices: [{ index: 0, finish_reason: finishReason, message: { role: "assistant", content: toolCalls ? null : JSON.stringify(content), ...(toolCalls ? { tool_calls: toolCalls } : {}) } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
}
const schema = z.strictObject({ answer: z.string() });

describe("free-provider configuration", () => {
  it("sends compact references in the real Groq request while validating the full original schema", async () => {
    const repeated = z.strictObject({ quote: z.string().min(3).max(500), source_url: z.url().max(2000), confidence: z.enum(["published", "needs_review"]) });
    const output = z.strictObject({ employer: repeated, contact: repeated });
    const value = { employer: { quote: "Published employer", source_url: "https://company.example", confidence: "published" }, contact: { quote: "Published person", source_url: "https://company.example/team", confidence: "published" } };
    const requests: Record<string, unknown>[] = [];
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", fetch: async (_url, init) => { requests.push(JSON.parse(String(init?.body))); return Response.json(completion(value)); } });
    expect(await invokeStructured(factory, { schema: output, name: "proofs", maxOutputTokens: 512, messages: ["Read published evidence."] })).toEqual(value);
    const transport = requests[0].response_format as { json_schema: { schema: Record<string, unknown> } };
    expect(transport.json_schema.schema).toHaveProperty("$defs");
    expect(requests[0].max_tokens ?? requests[0].max_completion_tokens).toBe(512);
  });
  it("defaults to Groq and never borrows an existing paid OpenAI key", () => {
    expect(runtime.readAgentModelConfig("scout", { OPENAI_API_KEY: "paid-key" })).toMatchObject({ provider: "groq", apiKey: undefined, keyName: "GROQ_API_KEY", model: "openai/gpt-oss-20b" });
  });
  it("keeps model overrides and credentials within the explicitly selected provider", () => {
    expect(runtime.readAgentModelConfig("cv", { AI_PROVIDER: "groq", GROQ_API_KEY: "free-key", OPENAI_API_KEY: "paid-key", OPENAI_CV_MODEL: "paid-model" })).toMatchObject({ provider: "groq", apiKey: "free-key", model: "openai/gpt-oss-20b" });
    expect(runtime.readAgentModelConfig("tracker", { AI_PROVIDER: "openai", OPENAI_API_KEY: "paid-key", OPENAI_TRACKER_MODEL: "explicit-model" })).toMatchObject({ provider: "openai", apiKey: "paid-key", model: "explicit-model" });
  });
  it("rejects an unknown provider instead of silently selecting a paid one", () => {
    expect(() => runtime.readAgentModelConfig("dashboard", { AI_PROVIDER: "unknown", OPENAI_API_KEY: "paid-key" })).toThrow();
  });
});

describe("Groq LangChain provider boundaries", () => {
  it("distinguishes provider JSON validation errors from credential failures without exposing the rejected draft", async () => {
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", fetch: async () => Response.json({ error: { code: "json_validate_failed", message: "private-profile-details", failed_generation: "private-cv-draft" } }, { status: 400 }) });
    await expect(createLangChainResumeModel(factory).extractKeywords(target)).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
  it.each([[413, "MODEL_INPUT_TOO_LARGE"], [429, "MODEL_RATE_LIMITED"], [401, "MODEL_AUTH_FAILED"]])("reports HTTP %i CV failures without disclosing the provider response", async (status, code) => {
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", fetch: async () => Response.json({ error: { message: "private-api-key-and-payload", type: "tokens", code: "rate_limit_exceeded" } }, { status: Number(status), headers: { "retry-after": "60" } }) });
    let failure: unknown;
    try { await createLangChainResumeModel(factory).extractKeywords(target); } catch (error) { failure = error; }
    expect(failure).toMatchObject({ code });
    expect((failure as Error).message).not.toContain("private-api-key");
    if (status === 429) expect((failure as Error).message).toMatch(/1 minute|60 seconds/);
  });
  it("uses only Groq transport with strict JSON schema and retains developer instructions", async () => {
    const requests: { url: string; body: Record<string, unknown> }[] = [];
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "free-test-key", model: "openai/gpt-oss-20b", fetch: async (url, init) => {
      requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return Response.json(completion({ answer: "supported" }));
    } });
    expect(await invokeStructured(factory, { schema, name: "verified_answer", maxOutputTokens: 100, messages: [{ role: "developer", content: "Never invent evidence." }, { role: "user", content: "Summarize the supplied evidence." }] })).toEqual({ answer: "supported" });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(requests[0].body.response_format).toMatchObject({ type: "json_schema", json_schema: { strict: true, schema: { additionalProperties: false } } });
    expect(JSON.stringify(requests[0].body.messages)).toContain("Never invent evidence.");
    expect(requests[0].body).not.toHaveProperty("store");
    expect(requests[0].body).not.toHaveProperty("include");
  });
  it.each(["length", "content_filter"])("rejects %s responses even when their JSON parses", async (reason) => {
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", fetch: async () => Response.json(completion({ answer: "partial" }, reason)) });
    await expect(invokeStructured(factory, { schema, name: "answer", maxOutputTokens: 100, messages: ["request"] })).rejects.toMatchObject({ code: "incomplete" });
  });
  it("adapts unsupported URI annotations without deleting a property named format", async () => {
    const bodies: Record<string, unknown>[] = [];
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", fetch: async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return Response.json(completion({ sourceUrl: "https://company.example/careers", format: "published" })); } });
    const result = await invokeStructured(factory, { schema: z.strictObject({ sourceUrl: z.url(), format: z.string() }), name: "source", maxOutputTokens: 100, messages: ["Read the source."] });
    expect(result.sourceUrl).toBe("https://company.example/careers");
    const format = bodies[0].response_format as { json_schema: { schema: { properties: Record<string, Record<string, unknown>> } } };
    expect(format.json_schema.schema.properties.sourceUrl).not.toHaveProperty("format");
    expect(format.json_schema.schema.properties.format).toMatchObject({ type: "string" });
  });
  it("still rejects an invalid URL after provider-schema adaptation", async () => {
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", fetch: async () => Response.json(completion({ sourceUrl: "invented invalid URL" })) });
    await expect(invokeStructured(factory, { schema: z.strictObject({ sourceUrl: z.url() }), name: "source", maxOutputTokens: 100, messages: ["Read the source."] })).rejects.toMatchObject({ code: "invalid_output" });
  });
  it("sends complete local evidence tool continuations to Groq in a single generation request", async () => {
    const requests: Record<string, unknown>[] = [];
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body))); return Response.json(completion(validModelResume()));
    } });
    expect(await createLangChainResumeModel(factory).generate(target, ["React", "TypeScript", "PostgreSQL", "Docker"], {
      studentId,
      async read_user_static_profile(args) { expect(args).toEqual({ user_id: studentId }); return { static_profile_json: profile, github_username: "student" }; },
      async fetch_github_repos(args) { expect(args).toEqual({ github_username: "student" }); return repositories; },
    })).toEqual(validModelResume());
    expect(requests).toHaveLength(1);
    const messages = requests[0].messages as { role: string; content: string; tool_call_id?: string; tool_calls?: { id: string }[] }[];
    expect(messages.filter((message) => message.role === "tool").map((message) => JSON.parse(message.content))).toEqual([
      { static_profile_json: profile, github_username: "student" }, repositories,
    ]);
    const assistantIds = messages.flatMap((message) => message.tool_calls?.map((call) => call.id) ?? []);
    expect(messages.filter((message) => message.role === "tool").map((message) => message.tool_call_id)).toEqual(assistantIds);
  });
  it("makes one request and does not fall back to OpenAI after a Groq quota failure", async () => {
    const urls: string[] = [];
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", fetch: async (url) => { urls.push(String(url)); return Response.json({ error: { message: "Rate limit", type: "rate_limit_error" } }, { status: 429 }); } });
    await expect(invokeStructured(factory, { schema, name: "answer", maxOutputTokens: 100, messages: ["request"] })).rejects.toMatchObject({ code: "unavailable" });
    expect(urls).toEqual(["https://api.groq.com/openai/v1/chat/completions"]);
  });
  it("honors one bounded Groq retry-after when explicitly allowed for Scout", async () => {
    let calls = 0;
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "test", model: "openai/gpt-oss-20b", maxRateLimitWaitMs: 1000, fetch: async () => ++calls === 1 ? Response.json({ error: { code: "rate_limit_exceeded" } }, { status: 429, headers: { "retry-after": "0" } }) : Response.json(completion({ answer: "ready" })) });
    expect(await invokeStructured(factory, { schema, name: "answer", maxOutputTokens: 100, messages: ["request"] })).toEqual({ answer: "ready" });
    expect(calls).toBe(2);
  });
});
