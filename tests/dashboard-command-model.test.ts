import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createLangChainDashboardCommandModel } from "../src/lib/dashboard/command-model";
import { parseDemoDashboardIntent } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { response, jsonMessage, scriptedChat } from "./fixtures/chat";

const intent = parseDemoDashboardIntent("Show my interviews", demoSnapshot("student"));

describe("bounded dashboard AI tools", () => {
  it("executes the actual server query without a redundant provider request", async () => {
    const state = scriptedChat([response([jsonMessage(intent)])]);
    const inputs = state.requests;
    const model = createLangChainDashboardCommandModel(state.factory);
    expect(await model.parseIntent("Show my interviews", "tpo")).toEqual(intent);
    const actual = await model.invokeQuery!(intent, async () => ({ protectedCount: 2 }));
    expect(actual).toEqual({ protectedCount: 2 });
    expect(JSON.stringify(inputs[0])).toContain("Placement Intelligence Coordinator");
    expect(JSON.stringify(inputs)).not.toMatch(/student_id|gmail_oauth_refresh_token|SELECT\s/);
    expect(inputs).toHaveLength(1);
  });

  it("executes the bound query exactly once without consulting a model", async () => {
    const state = scriptedChat([]);
    const model = createLangChainDashboardCommandModel(state.factory);
    let queries = 0;
    await expect(model.invokeQuery!(intent, async () => { queries++; return "private result"; })).resolves.toBe("private result");
    expect(queries).toBe(1);
    expect(state.requests).toHaveLength(0);
  });

  it("rejects incomplete responses and hides provider error details", async () => {
    const incomplete = createLangChainDashboardCommandModel(scriptedChat([response([jsonMessage(intent)], "incomplete")]).factory);
    await expect(incomplete.parseIntent("Show applications", "student")).rejects.toMatchObject({ code: "COMMAND_MODEL_UNAVAILABLE" });
    const failure = createLangChainDashboardCommandModel(scriptedChat([new Error("secret api key in upstream error")]).factory);
    await expect(failure.parseIntent("Show applications", "student")).rejects.toThrow("Configure the AI provider");
  });

  it("retries once when the model returns malformed output, then reports it", async () => {
    const recovered = scriptedChat([response([jsonMessage({ action: "not-an-action" })]), response([jsonMessage(intent)])]);
    await expect(createLangChainDashboardCommandModel(recovered.factory).parseIntent("Which saved jobs are hybrid?", "student")).resolves.toEqual(intent);
    expect(recovered.requests).toHaveLength(2);
    const broken = scriptedChat([response([jsonMessage({ action: "x" })]), response([jsonMessage({ action: "y" })])]);
    await expect(createLangChainDashboardCommandModel(broken.factory).parseIntent("Which saved jobs are hybrid?", "student")).rejects.toMatchObject({ code: "COMMAND_MODEL_INVALID" });
  });
});
