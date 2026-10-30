import { timingSafeEqual } from "node:crypto";

export function createGmailSchedulerHandler({ secret, sync }: { secret(): string | undefined; sync(): Promise<{ attempted: number; checked: number; pending: number; failed: number }> }) {
  return async (request: Request) => {
    const key = secret();
    const headers = { "cache-control": "no-store" };
    if (!key || Buffer.byteLength(key) < 32) return Response.json({ error: "SCHEDULER_NOT_CONFIGURED" }, { status: 503, headers });
    const supplied = request.headers.get("authorization") ?? "";
    const expected = `Bearer ${key}`;
    if (Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return Response.json({ error: "UNAUTHORIZED_SCHEDULER" }, { status: 401, headers });
    try { return Response.json(await sync(), { headers }); }
    catch { return Response.json({ error: "SCHEDULER_RETRY_REQUIRED" }, { status: 503, headers }); }
  };
}
