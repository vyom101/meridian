import { z } from "zod";
import { ScoutError } from "./errors";

export type DiscoveryHttpOptions = { apiKey?: string; fetchImpl?: typeof fetch; timeoutMs?: number; maxResponseBytes?: number };
async function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([pending, new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new Error("Discovery timeout"));
      signal.addEventListener("abort", onAbort, { once: true });
    })]);
  } finally { if (onAbort) signal.removeEventListener("abort", onAbort); }
}

/** No retries or redirects; errors never include a provider's response body. */
export async function postDiscoveryJson(url: string, body: unknown, headers: Record<string, string>, options: DiscoveryHttpOptions, failure: (status?: number) => ScoutError): Promise<unknown> {
  const timeout = z.number().int().min(1).max(30_000).parse(options.timeoutMs ?? 10_000);
  const maxBytes = z.number().int().min(1).max(2_000_000).parse(options.maxResponseBytes ?? 1_000_000);
  const signal = AbortSignal.timeout(timeout);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await abortable((options.fetchImpl ?? fetch)(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal, cache: "no-store" }), signal);
    reader = response.body?.getReader();
    if (!response.ok) throw failure(response.status);
    if (!reader || Number(response.headers.get("content-length")) > maxBytes) throw failure();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw failure();
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch (error) {
    void reader?.cancel().catch(() => {});
    throw error instanceof ScoutError ? error : failure();
  } finally { reader?.releaseLock(); }
}
