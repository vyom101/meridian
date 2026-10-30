import { describe, expect, it } from "vitest";
import { createPlacementChatModel } from "../src/lib/ai/runtime";
import { createLangChainScoutModel } from "../src/lib/agents/scout/model";
import { jsonMessage, response } from "./fixtures/chat";
import { scoutSource } from "./fixtures/scout";

describe("DeepSeek reasoning and structured Scout output", () => {
  it("still rejects oversized intermediate provider output", async () => {
    const factory = createPlacementChatModel({ provider: "deepseek", apiKey: "test", model: "deepseek-flash", fetch: async () => Response.json(response([{ type: "reasoning", id: "reasoning-test", status: "completed", summary: [], content: [{ type: "reasoning_text", text: "r".repeat(70_000) }] }, jsonMessage({ candidates: [] })])) });
    await expect(createLangChainScoutModel(factory, "deepseek").extractCompanyCandidates!("Find hybrid startups in Mumbai", [scoutSource()])).rejects.toMatchObject({ code: "SCOUT_MODEL_INVALID" });
  });
  it("leaves room for JSON after reasoning in the company shortlist, details and employer identity steps", async () => {
    const requests: Record<string, unknown>[] = [];
    const factory = createPlacementChatModel({ provider: "deepseek", apiKey: "test", model: "deepseek-flash", fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body)); requests.push(body);
      // Reproduce the real provider: its combined cap can be exhausted entirely
      // by reasoning before any structured output exists.
      if (body.max_output_tokens < 8192) return Response.json(response([], "incomplete"));
      const value = body.text.format.name === "scout_company_candidates" ? { candidates: [] } : { companies: [] };
      return Response.json(response([{ type: "reasoning", id: "reasoning-test", status: "completed", summary: [], content: [{ type: "reasoning_text", text: "r".repeat(25_000) }] }, jsonMessage(value)]));
    } });
    const model = createLangChainScoutModel(factory, "deepseek");
    await expect(model.extractCompanyCandidates!("Find hybrid startups in Mumbai", [scoutSource()])).resolves.toEqual({ candidates: [] });
    await expect(model.extractCompanyDetails!("Resolve a company", [scoutSource()])).resolves.toEqual({ companies: [], contacts: [] });
    await expect(model.extractDiscoveries('Resolve the official website domain for employer "Acme". Contacts must be empty.', [scoutSource()])).resolves.toEqual({ companies: [], contacts: [] });
    expect(requests).toHaveLength(3);
    expect(requests.every((request) => request.reasoning && (request.reasoning as { effort: string }).effort === "low")).toBe(true);
    expect(requests.map((request) => request.max_output_tokens)).toEqual([8192, 8192, 8192]);
  });
});
