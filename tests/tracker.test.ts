import { describe, expect, it } from "vitest";
import { createTrackerService, type TrackerModel } from "../src/lib/agents/tracker/service";
import { createLangChainTrackerModel } from "../src/lib/agents/tracker/model";
import { TRACKER_SYSTEM_PROMPT } from "../src/lib/agents/tracker/prompt";
import type { StageUpdate, TrackerClassification, TrackerResult } from "../src/lib/agents/tracker/schemas";
import type { GmailMessage } from "../src/lib/gmail/client";
import { response, jsonMessage as outputMessage, scriptedChat } from "./fixtures/chat";
import { createPlacementChatModel } from "../src/lib/ai/runtime";

const studentId = "10000000-0000-4000-8000-000000000001";
const leaseId = "40000000-0000-4000-8000-000000000001";
const message: GmailMessage = { id: "mail-1", threadId: "thread-1", receivedAt: new Date("2026-10-19T10:00:00Z"), subject: "Acme Developer assessment", from: "hr@acme.example", body: "Complete the HackerRank assessment for the Developer role at Acme.", labels: ["INBOX"] };
const classification: TrackerClassification = { is_recruitment_related: true, company_name: "Acme", role_title: "Developer", new_stage: "oa_received", company_evidence: "Acme", role_evidence: "Developer", stage_evidence: "HackerRank assessment" };
const result: TrackerResult = { outcome: "updated", applicationId: "50000000-0000-4000-8000-000000000001", notification: "Developer at Acme: assessment received.", duplicate: false };
const expectedUpdate: StageUpdate = { student_id: studentId, company_name: "Acme", role_title: "Developer", new_stage: "oa_received", reason: "Detected oa_received via Gmail on 2026-10-19 (message mail-1).", gmail_thread_id: "thread-1" };
function setup(options: { classification?: unknown; skipTool?: boolean; injectedStudent?: boolean; failure?: boolean } = {}) {
  const events: unknown[] = [];
  let classified = 0;
  const model: TrackerModel = {
    async classify() { classified++; return options.classification ?? classification; },
    async upsert(update, handler) { if (!options.skipTool) await handler(options.injectedStudent ? { ...update, student_id: "10000000-0000-4000-8000-000000000002" } : update); },
  };
  const service = createTrackerService({ model, store: { async apply(value) { events.push(value); if (options.failure) throw new Error("database rejected"); return result; } } });
  return { service, events, classified: () => classified };
}
describe("Agent 3 classification and bound stage tool", () => {
  it("calls the stage tool with evidence-bound identity, stage, thread, and reason", async () => {
    const state = setup();
    expect(await state.service.processMessage(studentId, leaseId, message)).toEqual(result);
    expect(state.events).toEqual([{ studentId, leaseId, messageId: "mail-1", threadId: "thread-1", receivedAt: message.receivedAt, update: expectedUpdate }]);
  });
  it("ignores unrelated messages and sent/draft/spam/trash without invoking the stage tool", async () => {
    const unrelated = setup({ classification: { ...classification, is_recruitment_related: false } });
    await unrelated.service.processMessage(studentId, leaseId, message);
    expect(unrelated.events).toEqual([expect.objectContaining({ update: null })]);
    for (const label of ["SENT", "DRAFT", "SPAM", "TRASH"]) {
      const state = setup();
      await state.service.processMessage(studentId, leaseId, { ...message, labels: [label] });
      expect(state.classified()).toBe(0);
      expect(state.events).toEqual([expect.objectContaining({ update: null })]);
    }
  });
  it("records incomplete recruitment identities for review without inventing them", async () => {
    const state = setup({ classification: { ...classification, role_title: null, role_evidence: null } });
    await state.service.processMessage(studentId, leaseId, message);
    expect(state.events).toEqual([expect.objectContaining({ update: null, review: true, reviewReason: "missing_role" })]);
  });
  it.each([
    ["Please complete the coding challenge on HackerEarth for the Developer role at Acme.", "coding challenge on HackerEarth"],
    ["Your Codility test for the Developer role at Acme is ready.", "Your Codility test"],
    ["Acme invites you to a CodeSignal General Coding Framework for the Developer role.", "CodeSignal General Coding Framework"],
    ["Please submit the take home assignment for the Developer role at Acme.", "take home assignment"],
  ])("accepts common assessment platforms and assignments as OA evidence: %s", async (body, stage_evidence) => {
    const state = setup({ classification: { ...classification, stage_evidence } });
    await state.service.processMessage(studentId, leaseId, { ...message, body });
    expect(state.events).toEqual([expect.objectContaining({ update: expectedUpdate })]);
  });
  it.each([
    { ...classification, company_name: "Invented" },
    { ...classification, stage_evidence: "Congratulations on your offer" },
    { ...classification, new_stage: "offer_received" },
  ])("rejects unsupported classifications instead of writing a stage", async (value) => {
    const state = setup({ classification: value });
    await expect(state.service.processMessage(studentId, leaseId, message)).rejects.toMatchObject({ code: "UNSUPPORTED_CLASSIFICATION" });
    expect(state.events).toEqual([]);
  });
  it("rejects skipped tools, account substitution, and failed persistence", async () => {
    await expect(setup({ skipTool: true }).service.processMessage(studentId, leaseId, message)).rejects.toMatchObject({ code: "MISSING_TRACKER_TOOL" });
    await expect(setup({ injectedStudent: true }).service.processMessage(studentId, leaseId, message)).rejects.toMatchObject({ code: "FORBIDDEN_TRACKER_UPDATE" });
    await expect(setup({ failure: true }).service.processMessage(studentId, leaseId, message)).rejects.toThrow();
  });
  it("does not persist the same bound tool twice when a handler is called concurrently", async () => {
    let writes = 0;
    const service = createTrackerService({
      model: { async classify() { return classification; }, async upsert(update, handler) { await Promise.all([handler(update), handler(update)]); } },
      store: { async apply() { writes++; await Promise.resolve(); return result; } },
    });
    await expect(service.processMessage(studentId, leaseId, message)).resolves.toEqual(result);
    expect(writes).toBe(1);
  });
  it("keeps concurrent mailbox events isolated through classification and persistence", async () => {
    const otherStudent = "10000000-0000-4000-8000-000000000002";
    const events: unknown[] = [];
    const service = createTrackerService({
      model: { async classify(email) { await Promise.resolve(); return { ...classification, company_name: email.id === "mail-1" ? "Acme" : "Beta", company_evidence: email.id === "mail-1" ? "Acme" : "Beta" }; }, async upsert(update, handler) { await Promise.resolve(); await handler(update); } },
      store: { async apply(event) { events.push(event); return result; } },
    });
    await Promise.all([
      service.processMessage(studentId, leaseId, message),
      service.processMessage(otherStudent, "40000000-0000-4000-8000-000000000002", { ...message, id: "mail-2", threadId: "thread-2", subject: "Beta Developer assessment", from: "hr@beta.example", body: "Complete the HackerRank assessment for the Developer role at Beta." }),
    ]);
    expect(events).toHaveLength(2);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ studentId, messageId: "mail-1", threadId: "thread-1", update: expect.objectContaining({ student_id: studentId, company_name: "Acme", gmail_thread_id: "thread-1" }) }),
      expect.objectContaining({ studentId: otherStudent, messageId: "mail-2", threadId: "thread-2", update: expect.objectContaining({ student_id: otherStudent, company_name: "Beta", gmail_thread_id: "thread-2" }) }),
    ]));
  });
});

function scripted(replies: unknown[]) {
  const state = scriptedChat(replies);
  return { requests: state.requests, model: createLangChainTrackerModel(state.factory) };
}
describe("Tracker LangChain adapter", () => {
  it.each([[413, "TRACKER_INPUT_TOO_LARGE"], [429, "TRACKER_RATE_LIMITED"], [401, "TRACKER_AUTH_FAILED"], [403, "TRACKER_AUTH_FAILED"], [400, "TRACKER_INVALID_OUTPUT"]] as const)("preserves a safe provider diagnosis for HTTP %i without retrying or leaking email text", async (status, code) => {
    let calls = 0;
    const factory = createPlacementChatModel({ provider: "groq", apiKey: "synthetic-key", model: "openai/gpt-oss-20b", fetch: async () => {
      calls++;
      return Response.json({ error: { code: status === 400 ? "json_validate_failed" : "provider_failure", message: "private-email-and-key", failed_generation: "private-generated-email" } }, { status, headers: { "retry-after": "60" } });
    } });
    let failure: unknown;
    try { await createLangChainTrackerModel(factory).classify(message); } catch (error) { failure = error; }
    expect(failure).toMatchObject({ code });
    // Malformed structured output gets exactly one fresh attempt; other failures none.
    expect(calls).toBe(status === 400 ? 2 : 1);
    expect(JSON.stringify(failure)).not.toContain("private-");
    expect((failure as Error).message).not.toContain("private-");
    if (status === 429) expect((failure as Error).message).toContain("60 seconds");
  });

  it("retries once after a malformed classification and accepts the second answer", async () => {
    const state = scripted([response([outputMessage({ private_field: "x" })]), response([outputMessage(classification)])]);
    await expect(state.model.classify(message)).resolves.toEqual(classification);
    expect(state.requests).toHaveLength(2);
  });

  it("treats empty strings, unknown stages and over-long names from the model as absent", async () => {
    const state = scripted([response([outputMessage({ ...classification, company_name: "  ", role_evidence: "", new_stage: "Assessment", role_title: "x".repeat(400) })])]);
    await expect(state.model.classify(message)).resolves.toEqual({ ...classification, company_name: null, role_evidence: null, new_stage: null, role_title: null });
  });

  it("clears every field of an unrelated email", async () => {
    const state = scripted([response([outputMessage({ ...classification, is_recruitment_related: false })])]);
    await expect(state.model.classify(message)).resolves.toEqual({ is_recruitment_related: false, company_name: null, role_title: null, new_stage: null, company_evidence: null, role_evidence: null, stage_evidence: null });
  });

  it("identifies invalid structured classifications without exposing the draft", async () => {
    await expect(scripted([response([outputMessage({ private_field: "private-email-text" })]), response([outputMessage({ private_field: "private-email-text" })])]).model.classify(message)).rejects.toMatchObject({ code: "TRACKER_INVALID_OUTPUT" });
  });

  it("uses the exact prompt and strict Structured Outputs for classification", async () => {
    const state = scripted([response([outputMessage(classification)])]);
    expect(await state.model.classify(message)).toEqual(classification);
    expect(state.requests[0]).toMatchObject({ store: false, text: { format: { type: "json_schema", strict: true } } });
    expect((state.requests[0].input as { content: string }[])[0].content).toBe(TRACKER_SYSTEM_PROMPT);
  });
  it("executes the one allowed stage tool without an additional model request", async () => {
    const state = scripted([]);
    const writes: unknown[] = [];
    await state.model.upsert(expectedUpdate, async (value) => { writes.push(value); return result; });
    expect(writes).toEqual([expectedUpdate]);
    expect(state.requests).toHaveLength(0);
  });
  it.each(["incomplete", "refusal", "malformed"])("rejects %s classifications", async (kind) => {
    const output = kind === "refusal" ? [{ type: "message", id: "msg", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "Cannot comply" }] }] : [outputMessage(kind === "malformed" ? { bad: true } : classification)];
    await expect(scripted([response(output, kind === "incomplete" ? "incomplete" : "completed")]).model.classify(message)).rejects.toThrow();
  });
});
