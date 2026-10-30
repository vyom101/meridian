import { describe, expect, it } from "vitest";
import { createLangChainScoutModel } from "../src/lib/agents/scout/model";
import { ScoutError } from "../src/lib/agents/scout/errors";
import { SCOUT_SYSTEM_PROMPT } from "../src/lib/agents/scout/prompt";
import { jsonMessage, response, scriptedChat } from "./fixtures/chat";
import { noScoutFilters, scoutBatch, scoutSource } from "./fixtures/scout";

function modelFor(replies: unknown[]) {
  const state = scriptedChat(replies);
  return { model: createLangChainScoutModel(state.factory), requests: state.requests };
}

describe("Scout LangChain adapter", () => {
  it("uses bounded intermediate contracts for company names and official-domain details", async () => {
    const state = modelFor([response([jsonMessage({ candidates: [] })]), response([jsonMessage({ companies: [] })])]);
    expect(await state.model.extractCompanyCandidates!("Find startups", [scoutSource()])).toEqual({ candidates: [] });
    expect(await state.model.extractCompanyDetails!("Resolve Acme", [scoutSource()])).toEqual({ companies: [], contacts: [] });
    expect(state.requests.map((request) => request.max_output_tokens)).toEqual([1024, 1024]);
    expect(state.requests.map((request) => (request.text as { format: { name: string } }).format.name)).toEqual(["scout_company_candidates", "scout_company_details"]);
  });
  it("resolves employer identity with a small structured response and fills unknown metadata on the server", async () => {
    const identity = { name: "Acme", domain: "acme.example", evidence: [{ source_url: "https://acme.example", quote: "Acme official website" }] };
    const state = modelFor([response([jsonMessage({ companies: [identity] })])]);
    expect(await state.model.extractDiscoveries('Resolve the official website domain for employer "Acme". Contacts must be empty.', [scoutSource()])).toMatchObject({ companies: [{ ...identity, headcount_range: null, hq_location: null, work_policy: null, industry_tags: [] }], contacts: [] });
    expect(state.requests[0]).toMatchObject({ max_output_tokens: 512, text: { format: { name: "scout_employer_identity" } } });
  });
  it("uses the exact Scout prompt and strict nullable structured intent within its token budget", async () => {
    const state = modelFor([response([jsonMessage(noScoutFilters)])]);
    expect(await state.model.parseIntent("Find companies", { role: "student", collegeName: "Example College" })).toEqual(noScoutFilters);
    expect(state.requests[0]).toMatchObject({ store: false, max_output_tokens: 2048, text: { format: { type: "json_schema", name: "scout_intent", strict: true } } });
    expect((state.requests[0].input as { content: string }[])[0].content).toBe(SCOUT_SYSTEM_PROMPT);
  });
  it("parses company/job/contact criteria and an independent alumni alternative in one structured request", async () => {
    const combined = { job_query: null, company_name: null, startup_only: true, contact_required: true, company_filters: { ...noScoutFilters, company_location: "Mumbai", headcount_range: "10-20", work_policy: "hybrid" }, alumni_filters: { ...noScoutFilters, person_location: "Mumbai", seniority_level: "vp_plus", is_alumni: true, use_my_college: true } };
    const state = modelFor([response([jsonMessage(combined)])]);
    expect(await state.model.parseCombinedIntent("Find jobs at Mumbai startups with 10-20 people and hybrid work; who do I contact? Or find my VP+ alumni in Mumbai", { role: "student", collegeName: "Example College" })).toEqual(combined);
    expect(state.requests).toHaveLength(1);
    expect(state.requests[0]).toMatchObject({ text: { format: { name: "combined_scout_intent", strict: true } } });
  });

  it("executes the named LangChain tool with no model request and returns its handler output", async () => {
    const args = { sql_filters: noScoutFilters };
    const state = modelFor([]);
    const result = await state.model.invokeTool("query_central_datalake", args, async (received) => { expect(received).toEqual(args); return { persisted: true }; });
    expect(result).toEqual({ persisted: true });
    expect(state.requests).toHaveLength(0);
  });

  it.each([{}, { sql_filters: {} }, { sql_filters: noScoutFilters, user_id: "untrusted" }])("rejects invalid tool parameters %j before invoking a handler", async (args) => {
    const state = modelFor([]);
    let called = false;
    await expect(state.model.invokeTool("query_central_datalake", args, async () => { called = true; })).rejects.toMatchObject({ code: "SCOUT_INVALID_TOOL" });
    expect(called).toBe(false);
    expect(state.requests).toHaveLength(0);
  });

  it("extracts structured discovery from supplied sources within its token budget", async () => {
    const state = modelFor([response([jsonMessage(scoutBatch())])]);
    expect(await state.model.extractDiscoveries("Find companies", [scoutSource()])).toEqual(scoutBatch());
    expect(state.requests[0]).toMatchObject({ store: false, max_output_tokens: 8000, text: { format: { type: "json_schema", name: "scout_discovery", strict: true } } });
    expect(state.requests[0].tools).toBeUndefined();
    expect(JSON.stringify(state.requests[0].input)).toContain(scoutSource().content);
  });
  it("shortlists alumni with a bounded structured call before any employer domain is known", async () => {
    const state = modelFor([response([jsonMessage({ candidates: [] })])]);
    expect(await state.model.extractAlumniCandidates!("Find senior alumni from my college", [scoutSource()])).toEqual({ candidates: [] });
    expect(state.requests[0]).toMatchObject({ store: false, max_output_tokens: 3072, text: { format: { name: "scout_alumni_candidates", strict: true } } });
    expect(JSON.stringify(state.requests[0].input)).toContain("school club");
  });
  it("bounds free-tier evidence context and retains published contact excerpts", async () => {
    const state = scriptedChat([response([jsonMessage({ companies: [], contacts: [] })])]);
    const sources = Array.from({ length: 10 }, (_, index) => ({ url: `https://company${index}.com/team`, title: "Company team", content: "Unrelated navigation text. ".repeat(700) + "\nMumbai founder contact https://www.linkedin.com/in/published-founder\n" }));
    await createLangChainScoutModel(state.factory, "groq").extractDiscoveries("Find Mumbai founders", sources);
    const input = state.requests[0].input as { role: string; content: string }[];
    const sent = JSON.parse(input.findLast((message) => message.role === "user")!.content).public_sources as { content: string }[];
    expect(sent).toHaveLength(10);
    expect(sent.reduce((total, source) => total + source.content.length, 0)).toBeLessThanOrEqual(6000);
    expect(sent.every((source) => source.content.includes("linkedin.com/in/published-founder"))).toBe(true);
    expect(state.requests[0].max_output_tokens).toBe(2048);
  });

  it.each([
    ["incomplete", "SCOUT_MODEL_INCOMPLETE"],
    ["malformed", "SCOUT_MODEL_INVALID"],
    ["refused", "SCOUT_MODEL_REFUSED"],
    ["oversized", "SCOUT_MODEL_INVALID"],
  ])("maps %s model responses to the existing safe domain error", async (kind, code) => {
    const output = kind === "refused" ? [{ type: "message", id: "msg_refusal", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "Cannot comply" }] }]
      : [jsonMessage(kind === "malformed" ? { sql: "SELECT *" } : kind === "oversized" ? { ...noScoutFilters, company_location: "x".repeat(300_001) } : noScoutFilters)];
    await expect(modelFor([response(output, kind === "incomplete" ? "incomplete" : "completed")]).model.parseIntent("Find", { role: "student", collegeName: "Example College" })).rejects.toMatchObject({ code });
  });

  it("does not retry or expose raw provider failures", async () => {
    const state = modelFor([new Error("secret-provider-detail")]);
    await expect(state.model.parseIntent("Find companies", { role: "student", collegeName: "Example College" })).rejects.toMatchObject({ code: "SCOUT_MODEL_UNAVAILABLE" });
    expect(state.requests).toHaveLength(1);
  });

  it("preserves safe errors from a server-bound tool handler", async () => {
    const args = { sql_filters: noScoutFilters };
    const state = modelFor([]);
    const failure = new ScoutError("SCOUT_LAKE_READ_FAILED", "The data lake could not be searched.");
    await expect(state.model.invokeTool("query_central_datalake", args, async () => { throw failure; })).rejects.toBe(failure);
  });
});
