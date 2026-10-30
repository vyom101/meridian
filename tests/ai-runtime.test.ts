import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AgentRuntimeError, executeBoundTool, invokeStructured } from "../src/lib/ai/runtime";
import { jsonMessage, response, scriptedChat } from "./fixtures/chat";

const messages = [{ role: "system" as const, content: "Return only the required structured value." }, { role: "user" as const, content: "A local test." }];
const schema = z.strictObject({ answer: z.string().min(1) });
const bound = { user_id: "10000000-0000-4000-8000-000000000001" };
const toolSchema = z.strictObject({ user_id: z.uuid() });

describe("LangChain provider runtime", () => {
  it("uses actual LangChain structured output with bounded tokens and response storage disabled", async () => {
    const state = scriptedChat([response([jsonMessage({ answer: "Ready" })])]);
    await expect(invokeStructured(state.factory, { schema, name: "local_result", messages, maxOutputTokens: 17 })).resolves.toEqual({ answer: "Ready" });
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]).toMatchObject({ store: false, stream: false, max_output_tokens: 17, text: { format: { type: "json_schema", name: "local_result", strict: true } } });
  });

  it("executes a Zod-backed LangChain tool exactly once and retains actual tool messages", async () => {
    let calls = 0;
    const actual = await executeBoundTool({ name: "read_profile", description: "Read this bound profile.", schema: toolSchema, boundArguments: bound,
      execute: async (args) => { calls++; expect(args).toEqual(bound); return { skills: ["React"] }; } });
    expect(calls).toBe(1);
    expect(actual.value).toEqual({ skills: ["React"] });
    expect(actual.messages.map((message) => message.getType())).toEqual(["ai", "tool"]);
    expect(actual.messages[0]).toMatchObject({ tool_calls: [{ name: "read_profile", args: bound }] });
    expect(actual.messages[1]).toMatchObject({ tool_call_id: actual.messages[0].tool_calls?.[0].id, content: '{"skills":["React"]}' });
  });

  it.each([null, {}, { user_id: "invalid" }, { ...bound, admin: true }])("rejects invalid bound arguments %j before executing side effects", async (args) => {
    let executed = false;
    await expect(executeBoundTool({ name: "read_profile", description: "Read profile.", schema: toolSchema, boundArguments: args, execute: async () => { executed = true; return {}; } })).rejects.toMatchObject({ code: "invalid_tool" });
    expect(executed).toBe(false);
  });

  it.each(["incomplete", "refused", "invalid", "oversized"])("rejects %s structured output", async (kind) => {
    const output = kind === "refused" ? [{ id: "refusal", type: "message", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "Cannot comply" }] }] : [jsonMessage(kind === "invalid" ? { wrong: true } : { answer: kind === "oversized" ? "x".repeat(1000) : "Ready" })];
    const state = scriptedChat([response(output, kind === "incomplete" ? "incomplete" : "completed")]);
    await expect(invokeStructured(state.factory, { schema, name: "safe_result", messages, maxOutputTokens: 30, maxOutputBytes: kind === "oversized" ? 500 : 10_000 })).rejects.toBeInstanceOf(AgentRuntimeError);
  });

  it("does not retry or reveal a provider's raw error", async () => {
    const state = scriptedChat([new Error("secret-provider-detail")]);
    await expect(invokeStructured(state.factory, { schema, name: "safe_result", messages, maxOutputTokens: 30 })).rejects.toMatchObject({ code: "unavailable" });
    expect(state.requests).toHaveLength(1);
  });

  it("preserves a trusted tool handler failure without treating it as provider output", async () => {
    const failure = new Error("A safe domain failure");
    await expect(executeBoundTool({ name: "read_profile", description: "Read profile.", schema: toolSchema, boundArguments: bound, execute: async () => { throw failure; } })).rejects.toBe(failure);
  });

  it("uses unique continuation IDs and isolates simultaneous tool arguments and results", async () => {
    const second = { user_id: "10000000-0000-4000-8000-000000000002" };
    const results = await Promise.all([bound, second].map((args) => executeBoundTool({
      name: "read_profile", description: "Read profile.", schema: toolSchema, boundArguments: args,
      execute: async (received) => { await Promise.resolve(); return { owner: received.user_id }; },
    })));
    expect(results.map((result) => result.value.owner)).toEqual([bound.user_id, second.user_id]);
    const ids = results.map((result) => result.messages[1].tool_call_id);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((id) => id.length <= 16)).toBe(true);
  });
});
