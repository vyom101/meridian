import { describe, expect, it } from "vitest";
import { createPlacementChatModel } from "../src/lib/ai/runtime";
import { createProfileImportModel } from "../src/lib/profile-import/model";
import { cvText, importedCv } from "./fixtures/profile-import";

describe("single-call Groq CV-field extraction", () => {
  it("uses strict structured output with a finite output budget and no tools or file bytes", async () => {
    const requests: Record<string, unknown>[] = [];
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "local-test", model: "openai/gpt-oss-20b", fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ id: "cv-import", object: "chat.completion", created: 1, model: "openai/gpt-oss-20b", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(importedCv()) } }] });
    } });
    expect(await createProfileImportModel(factory).extract(cvText)).toEqual(importedCv());
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ max_completion_tokens: 3072, response_format: { type: "json_schema", json_schema: { strict: true } } });
    expect(requests[0]).not.toHaveProperty("tools");
    expect(JSON.stringify(requests[0].messages)).toContain(cvText.split("\n")[0]);
    expect(JSON.stringify(requests[0])).not.toContain("base64");
  });
  it("does not retry or choose a paid provider when Groq rejects a request", async () => {
    const urls: string[] = [];
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "local-test", model: "openai/gpt-oss-20b", fetch: async (url) => { urls.push(String(url)); return Response.json({ error: { message: "Quota" } }, { status: 429 }); } });
    await expect(createProfileImportModel(factory).extract(cvText)).rejects.toThrow();
    expect(urls).toEqual(["https://api.groq.com/openai/v1/chat/completions"]);
  });
});
