import { TrackerError } from "../agents/tracker/errors";

export async function boundedJson(value: Request | Response, maxBytes: number): Promise<unknown> {
  if (Number(value.headers.get("content-length")) > maxBytes) throw new TrackerError("BODY_TOO_LARGE", "The request exceeds the supported size.");
  const reader = value.body?.getReader();
  if (!reader) throw new TrackerError("INVALID_PAYLOAD", "A JSON body is required.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value: chunk, done } = await reader.read();
      if (done) break;
      total += chunk.byteLength;
      if (total > maxBytes) { await reader.cancel(); throw new TrackerError("BODY_TOO_LARGE", "The request exceeds the supported size."); }
      chunks.push(chunk);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch (error) {
    if (error instanceof TrackerError) throw error;
    throw new TrackerError("INVALID_PAYLOAD", "The response must contain valid UTF-8 JSON.");
  } finally { reader.releaseLock(); }
}
export function decodeBase64Bytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(value) || value.replace(/=+$/, "").length % 4 === 1) throw new TrackerError("INVALID_PAYLOAD", "Invalid base64 content.");
  try {
    const bytes = Buffer.from(value, "base64url");
    if (bytes.toString("base64url") !== value.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")) throw new Error("noncanonical encoding");
    return bytes;
  } catch { throw new TrackerError("INVALID_PAYLOAD", "Invalid base64 content."); }
}
export function decodeBase64Text(value: string): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(decodeBase64Bytes(value)); }
  catch { throw new TrackerError("INVALID_PAYLOAD", "Invalid base64 or UTF-8 content."); }
}
