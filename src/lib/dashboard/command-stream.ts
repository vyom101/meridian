import { z } from "zod";
import { atsResumeSchema } from "../agents/cv-generator/schemas";
import type { DashboardCommandResult, DashboardStreamEvent } from "./types";

// Saved CVs predate the generator's fixed category list. The dashboard's
// TailoredCv contract allows named categories while retaining bounded content.
const dashboardResumeSchema = atsResumeSchema.extend({
  skills_categorized: z.record(z.string().min(1).max(100), z.array(z.string().max(2000)).max(150)).refine((value) => Object.keys(value).length <= 50),
});
const resultSchema = z.strictObject({
  kind: z.enum(["summary", "applications", "opportunities", "contacts", "candidates", "outreach", "cv", "discovery", "help", "preferences"]),
  title: z.string().min(1).max(1000), message: z.string().max(12_000), mode: z.enum(["demo", "live"]),
  items: z.array(z.strictObject({
    id: z.string().max(200), title: z.string().max(2000), subtitle: z.string().max(2000), detail: z.string().max(6000),
    badge: z.string().max(500).optional(), href: z.string().max(2000).optional(),
    recordKind: z.enum(["job", "contact", "alumni", "company"]).optional(), matchStatus: z.enum(["exact", "needs_review"]).optional(),
    sources: z.array(z.strictObject({ url: z.url().max(2000), title: z.string().max(500), quote: z.string().max(1000).optional() })).max(6).optional(),
  })).max(200),
  resume: dashboardResumeSchema.optional(),
  cvDraft:z.strictObject({reused:z.boolean(),generatedAt:z.iso.datetime(),sourceOnly:z.boolean().optional()}).optional(),
  followUp: z.strictObject({ interpretedAs: z.string().min(1).max(2000) }).optional(),
  proposal: z.strictObject({ title: z.string().max(1000), token: z.string().max(500_000), fields: z.array(z.strictObject({ label: z.string().max(100), before: z.string().max(30_000), after: z.string().max(30_000) })).max(20) }).optional(),
});
const statusSchema = z.strictObject({ message: z.string().min(1).max(2000) });
const errorSchema = statusSchema.extend({ code: z.string().max(100).optional() });
const progressSchema = statusSchema.extend({ found: z.array(z.strictObject({ name: z.string().min(1).max(200), title: z.string().max(300), company: z.string().max(300), href: z.string().max(2000) })).max(10).optional() });

export class DashboardStreamError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "DashboardStreamError";
  }
}

function invalidStream() {
  return new DashboardStreamError("The assistant returned an unreadable answer. Retry your request.", "INVALID_STREAM");
}

function httpError(status: number) {
  const message = status === 401 ? "Your session has ended. Sign in again to continue."
    : status === 403 ? "This command is unavailable in this workspace. Check your role and try again."
      : status === 429 ? "The assistant is busy. Wait a moment, then retry your request."
        : "The assistant could not complete the request. Retry in a moment.";
  return new DashboardStreamError(message, "HTTP_ERROR");
}

/** Parse bounded SSE frames, publishing the answer only after an explicit done. */
export async function readDashboardCommandStream(
  response: Response,
  onEvent?: (event: DashboardStreamEvent) => void,
  options: { signal?: AbortSignal; maxFrameBytes?: number; maxStreamBytes?: number } = {},
): Promise<DashboardCommandResult> {
  const isEventStream = /^text\/event-stream(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "");
  if (!response.ok && (!isEventStream || !response.body)) {
    void response.body?.cancel().catch(() => undefined);
    throw httpError(response.status);
  }
  if (!response.body || !isEventStream) {
    void response.body?.cancel().catch(() => undefined);
    throw new DashboardStreamError("The assistant could not open a response stream. Retry your request.", "INVALID_RESPONSE");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const maxFrame = options.maxFrameBytes ?? 1024 * 1024;
  const maxStream = options.maxStreamBytes ?? 2 * 1024 * 1024;
  let totalBytes = 0;
  let frameBytes = 0;
  let line = "";
  let eventName = "";
  let data: string[] = [];
  let skipLf = false;
  let result: DashboardCommandResult | undefined;
  let finished = false;
  let eventCount = 0;
  const abort = () => { void reader.cancel().catch(() => undefined); };
  const checkAbort = () => { if (options.signal?.aborted) throw new DOMException("Request cancelled", "AbortError"); };
  const limit = () => { throw new DashboardStreamError("The assistant answer was too large. Try a more specific request.", "STREAM_LIMIT"); };

  function dispatch() {
    if (!eventName && data.length === 0) return;
    if (++eventCount > 256) limit();
    let payload: unknown;
    try { payload = JSON.parse(data.join("\n")); } catch { throw invalidStream(); }
    if (eventName === "status") {
      const parsed = progressSchema.safeParse(payload);
      if (!parsed.success) throw invalidStream();
      onEvent?.({ type: "status", message: parsed.data.message, ...(parsed.data.found ? { found: parsed.data.found } : {}) });
    } else if (eventName === "result") {
      if (!response.ok) throw httpError(response.status);
      const parsed = resultSchema.safeParse(payload);
      if (result || !parsed.success) throw invalidStream();
      result = parsed.data;
    } else if (eventName === "error") {
      const parsed = errorSchema.safeParse(payload);
      if (!parsed.success) throw invalidStream();
      throw new DashboardStreamError(parsed.data.message, parsed.data.code ?? "COMMAND_ERROR");
    } else if (eventName === "done") {
      if (!result || !z.strictObject({}).safeParse(payload).success) throw invalidStream();
      finished = true;
    } else {
      throw invalidStream();
    }
  }

  function readLine() {
    if (line === "") {
      dispatch();
      eventName = "";
      data = [];
      frameBytes = 0;
    } else if (!line.startsWith(":")) {
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") eventName = value;
      if (field === "data") data.push(value);
    }
    line = "";
  }

  function consume(value: string) {
    for (const character of value) {
      if (skipLf && character === "\n") { skipLf = false; continue; }
      skipLf = false;
      const point = character.codePointAt(0)!;
      frameBytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
      if (frameBytes > maxFrame) limit();
      if (character === "\r" || character === "\n") {
        readLine();
        skipLf = character === "\r";
      } else {
        line += character;
      }
      if (finished) break;
    }
  }

  options.signal?.addEventListener("abort", abort, { once: true });
  try {
    checkAbort();
    while (!finished) {
      const chunk = await reader.read();
      checkAbort();
      if (chunk.done) {
        try { consume(decoder.decode()); } catch (error) {
          if (error instanceof DashboardStreamError) throw error;
          throw invalidStream();
        }
        if (!finished) throw new DashboardStreamError("The connection ended before the answer was complete. Retry your request.", "INCOMPLETE_STREAM");
        break;
      }
      totalBytes += chunk.value.byteLength;
      if (totalBytes > maxStream) limit();
      let decoded: string;
      try { decoded = decoder.decode(chunk.value, { stream: true }); } catch { throw invalidStream(); }
      consume(decoded);
    }
    checkAbort();
    onEvent?.({ type: "result", result: result! });
    onEvent?.({ type: "done" });
    return result!;
  } finally {
    options.signal?.removeEventListener("abort", abort);
    // Cancel before releasing to close unfinished or still-open network streams.
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
