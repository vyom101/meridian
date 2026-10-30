import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { configuredOrigin } from "../http/origin";
import type { WorkspaceActor } from "../workspace/schemas";
import { captureRequestSchema, captureTokenSchema, extensionOriginSchema, pairingCreateSchema, pairingExchangeSchema } from "./schemas";
import type { BrowserCaptureStore } from "./store";

const maxBodyBytes = 64 * 1024;
const emptyBody = z.strictObject({});
function appOrigin(request: Request) {
  const expected = configuredOrigin(process.env.APP_URL);
  if (!expected || request.headers.get("origin") !== expected || request.headers.get("sec-fetch-site") === "cross-site") {
    throw new DashboardError("CAPTURE_ORIGIN", "Open your student workspace to manage browser connections.", 403);
  }
}
function extensionOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!extensionOriginSchema.safeParse(origin).success) throw new DashboardError("CAPTURE_ORIGIN", "This request must come from your paired extension.", 403);
  return origin!;
}
async function readJson(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new DashboardError("CAPTURE_CONTENT_TYPE", "Submit capture details as JSON.", 415);
  }
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxBodyBytes)) throw new DashboardError("CAPTURE_TOO_LARGE", "Shorten the job description and try again.", 413);
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  if (reader) {
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > maxBodyBytes) { await reader.cancel(); throw new DashboardError("CAPTURE_TOO_LARGE", "Shorten the job description and try again.", 413); }
        chunks.push(part.value);
      }
    } finally { reader.releaseLock(); }
  }
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)) as unknown; }
  catch { throw new DashboardError("CAPTURE_INVALID_JSON", "The capture request could not be read.", 400); }
}
function headers(origin?: string): Record<string, string> {
  return { "Cache-Control": "no-store", Vary: "Origin", ...(origin ? { "Access-Control-Allow-Origin": origin } : {}) };
}
function errorResponse(error: unknown, origin?: string) {
  const known = error instanceof DashboardError ? error : error instanceof z.ZodError
    ? new DashboardError("CAPTURE_INVALID", "Review the company, role, public job URL and submission confirmation.", 400)
    : new DashboardError("CAPTURE_UNAVAILABLE", "Browser capture is unavailable. Retry after checking your connection.", 503);
  return Response.json({ error: { code: known.code, message: known.message } }, { status: known.status, headers: headers(origin) });
}

export function createBrowserCaptureHandlers(dependencies: { requireSession(): Promise<WorkspaceActor>; store(): BrowserCaptureStore }) {
  async function studentOperation(request: Request, operation: (actor: WorkspaceActor, value: unknown) => Promise<unknown>) {
    try {
      const actor = await dependencies.requireSession();
      if (actor.role !== "student") throw new DashboardError("CAPTURE_FORBIDDEN", "Browser capture requires a student account.", 403);
      appOrigin(request);
      return Response.json(await operation(actor, await readJson(request)), { headers: headers() });
    } catch (error) { return errorResponse(error); }
  }
  async function preflight(request: Request, purpose: "pair" | "capture") {
    try {
      const origin = extensionOrigin(request);
      const requested = (request.headers.get("access-control-request-headers") ?? "").toLowerCase().split(",").map((value) => value.trim()).filter(Boolean);
      if (request.headers.get("access-control-request-method") !== "POST" || requested.some((header) => !["authorization", "content-type"].includes(header))
        || !await dependencies.store().hasExtensionOrigin(origin, purpose)) throw new DashboardError("CAPTURE_ORIGIN", "Pair this extension from your student workspace first.", 403);
      return new Response(null, { status: 204, headers: { ...headers(origin), "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" } });
    } catch (error) { return errorResponse(error); }
  }
  return {
    createPairing: (request: Request) => studentOperation(request, (actor, value) => dependencies.store().createPairing(actor, pairingCreateSchema.parse(value))),
    listDevices: (request: Request) => studentOperation(request, (actor, value) => { emptyBody.parse(value); return dependencies.store().listDevices(actor); }),
    revokeDevice: (request: Request, id: string) => studentOperation(request, (actor, value) => { emptyBody.parse(value); z.uuid().parse(id); return dependencies.store().revokeDevice(actor, id); }),
    pairOptions: (request: Request) => preflight(request, "pair"),
    captureOptions: (request: Request) => preflight(request, "capture"),
    async exchangePairing(request: Request) {
      let allowedOrigin: string | undefined;
      try {
        const origin = extensionOrigin(request);
        const input = pairingExchangeSchema.parse(await readJson(request));
        const store = dependencies.store();
        if (!await store.hasExtensionOrigin(origin, "pair")) throw new DashboardError("CAPTURE_UNAUTHORIZED", "Create a new pairing code in your student workspace.", 401);
        allowedOrigin = origin;
        return Response.json(await store.exchangePairing(origin, input), { headers: headers(origin) });
      } catch (error) { return errorResponse(error, allowedOrigin); }
    },
    async capture(request: Request) {
      let allowedOrigin: string | undefined;
      try {
        const origin = extensionOrigin(request);
        const bearer = request.headers.get("authorization");
        const token = bearer?.startsWith("Bearer ") ? bearer.slice(7) : "";
        if (!captureTokenSchema.safeParse(token).success) throw new DashboardError("CAPTURE_UNAUTHORIZED", "Pair your extension before recording an application.", 401);
        const input = captureRequestSchema.parse(await readJson(request));
        const store = dependencies.store();
        if (!await store.hasExtensionOrigin(origin, "capture")) throw new DashboardError("CAPTURE_UNAUTHORIZED", "Your browser connection expired or was revoked. Pair again.", 401);
        allowedOrigin = origin;
        return Response.json(await store.capture(origin, token, input), { headers: headers(origin) });
      } catch (error) { return errorResponse(error, allowedOrigin); }
    },
  };
}
