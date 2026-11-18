import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { AIMessage, ChatMessage, HumanMessage, SystemMessage, coerceMessageLikeToMessage, type BaseMessage, type BaseMessageLike, ToolMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { ChatOpenAI } from "@langchain/openai";
import { ChatGroq } from "@langchain/groq";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { compactGroqSchema } from "./groq-schema";
import { groqRateLimitDelayMs } from "./groq-rate-limit";

export class AgentRuntimeError extends Error {
  constructor(public readonly code: "unavailable" | "incomplete" | "refused" | "invalid_output" | "invalid_tool", message: string,
    public readonly providerFailure?: { reason: "input_too_large" | "rate_limit" | "authentication" | "invalid_output"; retryAfterSeconds?: number }) {
    super(message); this.name = "AgentRuntimeError";
  }
}
function classifyProviderFailure(error: unknown): AgentRuntimeError["providerFailure"] {
  if (!error || typeof error !== "object") return undefined;
  const value = error as { status?: unknown; code?: unknown; error?: { code?: unknown; error?: { code?: unknown } }; headers?: Headers | Record<string, unknown> };
  if (value.status === 400 && [value.code, value.error?.code, value.error?.error?.code].includes("json_validate_failed")) return { reason: "invalid_output" };
  if (value.status === 413) return { reason: "input_too_large" };
  if (value.status === 401 || value.status === 403) return { reason: "authentication" };
  if (value.status !== 429) return undefined;
  const waitMs = groqRateLimitDelayMs(value.headers);
  const seconds = waitMs === undefined ? undefined : Math.ceil(waitMs / 1000);
  return { reason: "rate_limit", ...(seconds === undefined ? {} : { retryAfterSeconds: seconds }) };
}

export type ChatModelFactory = (maxOutputTokens: number) => ChatOpenAI | ChatGroq;
export type AgentMessages = BaseMessageLike[];
type AgentPurpose = "cv" | "scout" | "tracker" | "dashboard" | "import";
export type AgentProvider = "groq" | "openai" | "deepseek";
export function readAgentModelConfig(purpose: AgentPurpose, env: Record<string, string | undefined> = process.env) {
  const global = env.AI_PROVIDER || "groq";
  // Profile import (reading an uploaded resume) stays on Groq; every other agent follows the global provider.
  const defaultProvider = global === "deepseek" && purpose === "import" ? "groq" : global;
  const provider = z.enum(["groq", "openai", "deepseek"]).parse(env[`AI_${purpose.toUpperCase()}_PROVIDER`] || defaultProvider);
  const prefix = provider.toUpperCase();
  const keyName = `${prefix}_API_KEY`;
  return { provider, apiKey: env[keyName]?.trim() || undefined, keyName, maxRateLimitWaitMs: provider === "groq" && ["scout", "cv"].includes(purpose) ? 75_000 : provider === "groq" && purpose === "tracker" ? 20_000 : 0, model: env[`${prefix}_${purpose.toUpperCase()}_MODEL`]?.trim() || env[`${prefix}_MODEL`]?.trim() || (provider === "groq" ? "openai/gpt-oss-20b" : provider === "deepseek" ? "deepseek-flash" : "gpt-5.4-mini") };
}

function groqFetch(options: { fetch?: typeof globalThis.fetch; maxRateLimitWaitMs?: number }): typeof globalThis.fetch {
  const fetcher = options.fetch ?? globalThis.fetch;
  return async (url, init) => {
    const send = () => fetcher(url, { ...init, redirect: "error" });
    const budget = Math.max(0, Math.min(75_000, options.maxRateLimitWaitMs ?? 0));
    const deadline = Date.now() + budget;
    let response = await send();
    // Long Scout/CV operations can follow up to three explicit provider resets
    // inside one total deadline. The inbox tracker waits briefly (a free-tier
    // per-minute reset); short dashboard operations never wait.
    for (let attempt = 1; response.status === 429 && budget > 0 && attempt < 4; attempt++) {
      const reset = groqRateLimitDelayMs(response.headers);
      // Leave a small margin after fractional/rounded provider reset times.
      const waitMs = reset === undefined ? Infinity : Math.max(250, Math.ceil(reset) + 250);
      if (waitMs > deadline - Date.now()) break;
      void response.body?.cancel().catch(() => {});
      await delay(waitMs, undefined, { signal: init?.signal ?? undefined });
      response = await send();
    }
    return response;
  };
}

const deepseekModels = new WeakSet<ChatOpenAI>();
const localToolResults = new WeakMap<AIMessage, ToolMessage>();
function deepseekMessages(messages: AgentMessages): AgentMessages {
  const trusted: string[] = [], remaining: BaseMessage[] = [];
  for (let index = 0; index < messages.length; index++) {
    const message = coerceMessageLikeToMessage(messages[index]);
    if (message.getType() === "system" || ChatMessage.isInstance(message) && message.role === "developer") {
      if (typeof message.content !== "string") throw new AgentRuntimeError("invalid_output", "System instructions must be text.");
      trusted.push(message.content);
    } else if (AIMessage.isInstance(message) && localToolResults.has(message)) {
      const result = localToolResults.get(message)!;
      if (messages[index + 1] !== result || message.tool_calls?.length !== 1) throw new AgentRuntimeError("invalid_tool", "The local tool evidence was incomplete.");
      // These steps were executed locally, without a model reasoning turn.
      // DeepSeek thinking mode rejects replayed assistant calls without their
      // original reasoning. Send the complete executed evidence as data instead
      // of inventing reasoning or disabling the model's reasoning mode.
      remaining.push(new HumanMessage(JSON.stringify({ server_executed_tool: message.tool_calls[0].name, arguments: message.tool_calls[0].args, result: result.content })));
      index++;
    } else remaining.push(message);
  }
  // DeepSeek treats developer roles as user roles. Keep trusted instructions at
  // system priority; untrusted user/tool content retains its original role.
  return [...(trusted.length ? [new SystemMessage(trusted.join("\n\n"))] : []), ...remaining];
}

function deepseekSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const formats = new Set(["email", "hostname", "ipv4", "ipv6", "uuid"]);
  function visit(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).filter(([key, item]) => key !== "format" || typeof item !== "string" || formats.has(item)).map(([key, item]) => [key, visit(item)]));
  }
  // DeepSeek rejects the JSON Schema uri annotation. The original Zod schema
  // below still enforces every URL and all other application constraints.
  return visit(schema) as Record<string, unknown>;
}

/** No client is created until a live graph invokes a model node. */
export function createPlacementChatModel(options: { apiKey: string; model: string; provider?: AgentProvider; userId?: string; maxRateLimitWaitMs?: number; fetch?: typeof globalThis.fetch }): ChatModelFactory {
  return (maxOutputTokens) => {
    if (options.provider === "deepseek") {
      const user = options.userId ? `placement_${createHash("sha256").update(z.uuid().parse(options.userId)).digest("hex")}` : undefined;
      // DeepSeek counts reasoning and final JSON against the same cap. Small
      // extraction budgets otherwise expire before any JSON can be emitted.
      const model = new ChatOpenAI({ apiKey: options.apiKey, model: options.model, maxTokens: Math.max(8192, maxOutputTokens),
        timeout: 90_000, maxRetries: 0, streaming: false, useResponsesApi: true, temperature: 0,
        ...(user ? { user } : {}), modelKwargs: { store: false, reasoning: { effort: "low" } },
        configuration: { baseURL: "https://api.deepseek.com", ...(options.fetch ? { fetch: options.fetch } : {}) },
      });
      deepseekModels.add(model); return model;
    }
    return options.provider === "groq" ? new ChatGroq({
    apiKey: options.apiKey, model: options.model, maxTokens: Math.min(maxOutputTokens, 4096),
    timeout: options.maxRateLimitWaitMs ? 105_000 : 30_000, maxRetries: 0, streaming: false, temperature: 0, reasoningEffort: "low",
    baseUrl: "https://api.groq.com", fetch: groqFetch(options),
  }) : new ChatOpenAI({
    apiKey: options.apiKey, model: options.model, maxTokens: maxOutputTokens,
    timeout: 30_000, maxRetries: 0, streaming: false, useResponsesApi: true,
    zdrEnabled: true, modelKwargs: { store: false, include: ["reasoning.encrypted_content"] },
    configuration: { baseURL: "https://api.openai.com/v1", ...(options.fetch ? { fetch: options.fetch } : {}) },
    });
  };
}

function checkResponse(message: AIMessage, maxBytes: number) {
  const completed = message.response_metadata.model_provider === "groq"
    ? message.response_metadata.finish_reason === "stop"
    : message.response_metadata.status === "completed";
  if (!completed) throw new AgentRuntimeError("incomplete", "The model response did not complete.");
  if (message.additional_kwargs.refusal !== undefined) throw new AgentRuntimeError("refused", "The model declined the request.");
  const output = message.response_metadata.output;
  if (Buffer.byteLength(JSON.stringify(output ?? { content: message.content, tool_calls: message.tool_calls, invalid_tool_calls: message.invalid_tool_calls }), "utf8") > maxBytes) throw new AgentRuntimeError("invalid_output", "The model response exceeded its output limit.");
  if (Array.isArray(output) && output.some((item: { type?: string }) => !["message", "reasoning", "function_call"].includes(item.type ?? ""))) {
    throw new AgentRuntimeError("invalid_output", "The model returned an unsupported output type.");
  }
}

type StructuredOptions<S extends z.ZodType> = {
  schema: S; name: string; messages: AgentMessages; maxOutputTokens: number; maxOutputBytes?: number;
};

export async function invokeStructured<S extends z.ZodType>(factory: ChatModelFactory, options: StructuredOptions<S>): Promise<z.output<S>> {
  let result: { raw: BaseMessage; parsed: unknown };
  try {
    const model = factory(options.maxOutputTokens);
    const format = { name: options.name, method: "jsonSchema", strict: true, includeRaw: true } as const;
    const schema = z.toJSONSchema(options.schema);
    const isDeepSeek = model instanceof ChatOpenAI && deepseekModels.has(model);
    result = await model.withStructuredOutput(model instanceof ChatGroq ? compactGroqSchema(schema) : isDeepSeek ? deepseekSchema(schema) : schema, format).invoke(isDeepSeek ? deepseekMessages(options.messages) : options.messages);
  } catch (error) { throw new AgentRuntimeError("unavailable", "The AI provider could not complete the request.", classifyProviderFailure(error)); }
  if (!AIMessage.isInstance(result.raw)) throw new AgentRuntimeError("invalid_output", "The model returned an invalid message.");
  checkResponse(result.raw, options.maxOutputBytes ?? 300_000);
  if (result.raw.tool_calls?.length || result.raw.invalid_tool_calls?.length) throw new AgentRuntimeError("invalid_output", "The model returned a tool call instead of structured output.");
  const parsed = options.schema.safeParse(result.parsed);
  if (!parsed.success) throw new AgentRuntimeError("invalid_output", "The model returned invalid structured data.");
  return parsed.data;
}

type BoundToolOptions<S extends z.ZodType, T> = {
  name: string; description: string; schema: S; boundArguments: unknown;
  execute(args: z.output<S>): Promise<T>;
};

// These IDs correlate continuation messages within a worker, not account identities.
let boundToolSequence = 0;

/**
 * Execute a step whose tool and arguments have already been fixed by the graph.
 * Paying a model to echo them cannot add a decision. Keep real LangChain tool
 * execution and continuation messages so downstream reasoning sees all evidence.
 * Only trusted graph code may supply these arguments; services still enforce scope.
 */
export async function executeBoundTool<S extends z.ZodType, T>(options: BoundToolOptions<S, T>): Promise<{ value: T; messages: [AIMessage, ToolMessage] }> {
  const expectedResult = options.schema.safeParse(options.boundArguments);
  if (!expectedResult.success || typeof expectedResult.data !== "object" || expectedResult.data === null || Array.isArray(expectedResult.data)) {
    throw new AgentRuntimeError("invalid_tool", "The bound tool arguments were invalid.");
  }
  const expected = expectedResult.data;
  let executed = false;
  let value!: T;
  const boundTool = tool(async (args: unknown) => {
    const parsed = options.schema.safeParse(args);
    if (executed || !parsed.success || !isDeepStrictEqual(parsed.data, expected)) throw new AgentRuntimeError("invalid_tool", "The tool arguments did not match the bound request.");
    executed = true;
    value = await options.execute(parsed.data);
    return JSON.stringify(value) ?? "null";
  }, { name: options.name, description: options.description, schema: z.toJSONSchema(options.schema) });
  const message = new AIMessage({ content: "", tool_calls: [{
    type: "tool_call", id: `call_${(++boundToolSequence).toString(36)}`, name: options.name, args: expected as Record<string, unknown>,
  }] });
  // Pass the complete ToolCall so LangChain produces a proper continuation message.
  const toolMessage = await boundTool.invoke(message.tool_calls![0]);
  if (!executed || !ToolMessage.isInstance(toolMessage)) throw new AgentRuntimeError("invalid_tool", "The required tool did not complete.");
  localToolResults.set(message, toolMessage);
  return { value, messages: [message, toolMessage] };
}
