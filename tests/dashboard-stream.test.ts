import { describe, expect, it } from "vitest";
import { readDashboardCommandStream } from "../src/lib/dashboard/command-stream";
import type { DashboardCommandResult, DashboardStreamEvent } from "../src/lib/dashboard/types";
import { demoApplications } from "../src/db/seed/fixtures";

const result: DashboardCommandResult = { kind: "summary", title: "Your applications", message: "One application in Bengaluru.", mode: "demo", items: [{ id: "1", title: "Engineer · Bengaluru", subtitle: "Example company", detail: "Applied" }] };
const frame = (event: string, data: unknown, newline = "\n") => `event: ${event}${newline}data: ${JSON.stringify(data)}${newline}${newline}`;
function response(parts: Uint8Array[], onCancel?: () => void) {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) { for (const part of parts) controller.enqueue(part); controller.close(); },
    cancel() { onCancel?.(); },
  }), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}
const bytes = (value: string) => new TextEncoder().encode(value);
const complete = () => frame("status", { message: "Reading your applications" }) + frame("result", result) + frame("done", {});

describe("dashboard command stream", () => {
  it("decodes byte-split UTF-8 and emits a result only after done", async () => {
    const events: DashboardStreamEvent[] = [];
    const encoded = bytes(complete());
    const value = await readDashboardCommandStream(response(Array.from(encoded, (byte) => new Uint8Array([byte]))), (event) => events.push(event));
    expect(value).toEqual(result);
    expect(events).toEqual([{ type: "status", message: "Reading your applications" }, { type: "result", result }, { type: "done" }]);
  });

  it.each(["\r\n", "\r"])("accepts %j event boundaries and multiline data", async (newline) => {
    const lines = JSON.stringify(result, null, 2).split("\n").map((line) => `data: ${line}`).join(newline);
    const stream = `: keep alive${newline}${newline}event: result${newline}${lines}${newline}${newline}${frame("done", {}, newline)}`;
    expect(await readDashboardCommandStream(response([bytes(stream)]))).toEqual(result);
  });

  it("accepts the saved sample CV with its existing skill categories", async () => {
    const answer: DashboardCommandResult = { ...result, kind: "cv", resume: demoApplications[0].tailoredCvJson };
    expect(await readDashboardCommandStream(response([bytes(frame("result", answer) + frame("done", {}))]))).toEqual(answer);
  });

  it("does not publish a received result when the stream closes before done", async () => {
    const events: DashboardStreamEvent[] = [];
    await expect(readDashboardCommandStream(response([bytes(frame("result", result))]), (event) => events.push(event))).rejects.toMatchObject({ code: "INCOMPLETE_STREAM" });
    expect(events).toEqual([]);
  });

  it("does not publish a result when the done frame itself is unfinished", async () => {
    const events: DashboardStreamEvent[] = [];
    await expect(readDashboardCommandStream(response([bytes(frame("result", result) + "event: done\ndata: {}\n")]), (event) => events.push(event))).rejects.toMatchObject({ code: "INCOMPLETE_STREAM" });
    expect(events).toEqual([]);
  });

  it("rejects done without a validated result", async () => {
    await expect(readDashboardCommandStream(response([bytes(frame("done", {}))]))).rejects.toMatchObject({ code: "INVALID_STREAM" });
  });

  it.each([
    "event: status\ndata: {invalid}\n\n",
    frame("result", { ...result, items: [{ id: "1", title: "Broken" }] }),
    frame("status", { message: 42 }),
    frame("unexpected", {}),
    frame("result", result) + frame("result", result),
  ])("rejects malformed or unexpected payloads", async (stream) => {
    await expect(readDashboardCommandStream(response([bytes(stream + frame("done", {}))]))).rejects.toMatchObject({ code: "INVALID_STREAM" });
  });

  it("retains server error recovery text instead of completing a prior result", async () => {
    const events: DashboardStreamEvent[] = [];
    const stream = frame("result", result) + frame("error", { message: "Sign in again to continue.", code: "SESSION_EXPIRED" }) + frame("done", {});
    await expect(readDashboardCommandStream(response([bytes(stream)]), (event) => events.push(event))).rejects.toMatchObject({ code: "SESSION_EXPIRED", message: "Sign in again to continue." });
    expect(events).toEqual([]);
  });

  it("rejects an oversized unfinished frame before accepting any result", async () => {
    await expect(readDashboardCommandStream(response([bytes("data: " + "a".repeat(65))]), undefined, { maxFrameBytes: 64 })).rejects.toMatchObject({ code: "STREAM_LIMIT" });
  });

  it("bounds total stream size even for many small status frames", async () => {
    const stream = frame("status", { message: "Reading" }).repeat(10) + frame("result", result) + frame("done", {});
    await expect(readDashboardCommandStream(response([bytes(stream)]), undefined, { maxStreamBytes: 200 })).rejects.toMatchObject({ code: "STREAM_LIMIT" });
  });

  it("reports non-stream and failed HTTP responses as recoverable request errors", async () => {
    await expect(readDashboardCommandStream(Response.json({ ok: true }))).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(readDashboardCommandStream(Response.json({ error: "unauthorized" }, { status: 401 }))).rejects.toMatchObject({ code: "HTTP_ERROR" });
  });

  it("keeps a validated error from a failed HTTP event stream", async () => {
    const failed = new Response(frame("error", { message: "Choose a role you have access to, then retry.", code: "FORBIDDEN_ROLE" }) + frame("done", {}), { status: 403, headers: { "Content-Type": "text/event-stream" } });
    await expect(readDashboardCommandStream(failed)).rejects.toMatchObject({ code: "FORBIDDEN_ROLE", message: "Choose a role you have access to, then retry." });
  });

  it("never treats a failed HTTP response as a completed answer", async () => {
    const failed = new Response(frame("result", result) + frame("done", {}), { status: 503, headers: { "Content-Type": "text/event-stream" } });
    const events: DashboardStreamEvent[] = [];
    await expect(readDashboardCommandStream(failed, (event) => events.push(event))).rejects.toMatchObject({ code: "HTTP_ERROR" });
    expect(events).toEqual([]);
  });

  it("cancels a pending read when the component aborts its request", async () => {
    let cancelled = false;
    const pending = new Response(new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } }), { headers: { "Content-Type": "text/event-stream" } });
    const abort = new AbortController();
    const reading = readDashboardCommandStream(pending, undefined, { signal: abort.signal });
    abort.abort();
    await expect(reading).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled).toBe(true);
  });

  it("rejects invalid UTF-8 rather than returning a damaged result", async () => {
    await expect(readDashboardCommandStream(response([new Uint8Array([0xff])]))).rejects.toMatchObject({ code: "INVALID_STREAM" });
  });
});
