import { z } from "zod";
import { isSameAppOrigin } from "../http/origin";
import { DashboardError } from "./read-model";

export const maxVoiceBytes = 1_048_576;
const formats: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4", "audio/wav": "wav" };

async function boundedBytes(stream: ReadableStream<Uint8Array> | null, limit: number, signal: AbortSignal) {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => { abort = () => reject(new DashboardError("VOICE_TIMEOUT", "Voice upload timed out. Please try again.", 408)); });
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  try {
    while (true) {
      const part = await Promise.race([reader.read(), cancelled]);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) throw new DashboardError("VOICE_TOO_LARGE", "The recording is too large. Record a shorter request.", 413);
      chunks.push(part.value);
    }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
    return result;
  } finally {
    signal.removeEventListener("abort", abort);
    void reader.cancel().catch(() => {});
  }
}

function matchesFormat(bytes: Uint8Array, type: string) {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (type === "audio/webm") return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (type === "audio/ogg") return ascii(0, 4) === "OggS";
  if (type === "audio/mp4") return ascii(4, 8) === "ftyp";
  return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE";
}

/** Counts only, scoped to this server process. Audio and transcripts are never cached. */
export function createVoiceBudget(now = Date.now) {
  const accounts = new Map<string, { since: number; attempts: number }>();
  return (userId: string) => {
    const time = now();
    for (const [id, entry] of accounts) if (time - entry.since >= 3_600_000) accounts.delete(id);
    const entry = accounts.get(userId) ?? { since: time, attempts: 0 };
    if (entry.attempts >= 20 || (!accounts.has(userId) && accounts.size >= 1000)) {
      throw new DashboardError("VOICE_LIMIT", "Voice transcription limit reached. Try later or type your request.", 429);
    }
    entry.attempts++;
    accounts.set(userId, entry);
  };
}

export function createGroqTranscriber(options: { apiKey: string; fetch?: typeof fetch }) {
  return async (audio: Blob, requestSignal: AbortSignal) => {
    if (!options.apiKey.trim()) throw new DashboardError("VOICE_CONFIGURATION", "Voice transcription is not configured. You can still type or use browser voice.", 503);
    const body = new FormData();
    body.set("file", audio, `voice.${formats[audio.type] ?? "webm"}`);
    body.set("model", "whisper-large-v3-turbo");
    body.set("response_format", "verbose_json");
    body.set("temperature", "0");
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(30_000)]);
    try {
      const response = await (options.fetch ?? fetch)("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST", headers: { Authorization: `Bearer ${options.apiKey}` }, body, signal, redirect: "error", cache: "no-store",
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new DashboardError("VOICE_PROVIDER", response.status === 429 ? "Groq's transcription limit was reached. Try later or type your request." : "Voice transcription is unavailable. Try again or type your request.", response.status === 429 ? 429 : 502);
      }
      const bytes = await boundedBytes(response.body, 32_768, signal);
      const result = z.object({ text: z.string().trim().min(1).max(2000), duration: z.number().nonnegative().max(65) }).safeParse(JSON.parse(new TextDecoder().decode(bytes)));
      if (!result.success) throw new DashboardError("VOICE_INVALID", "No usable transcript was returned. Record a shorter, clear request and try again.", 422);
      return result.data.text;
    } catch (error) {
      if (error instanceof DashboardError) throw error;
      throw new DashboardError("VOICE_PROVIDER", "Voice transcription could not complete. Try again or type your request.", 502);
    }
  };
}

export function createVoiceHandler(dependencies: {
  requireSession(): Promise<{ userId: string }>;
  reserve(userId: string): void;
  transcribe(audio: Blob, signal: AbortSignal): Promise<string>;
}) {
  return async (request: Request) => {
    try {
      const actor = await dependencies.requireSession();
      if (!isSameAppOrigin(request)) throw new DashboardError("VOICE_ORIGIN", "Record voice from this app's dashboard.", 403);
      if (request.headers.get("x-audio-consent") !== "groq") throw new DashboardError("VOICE_CONSENT", "Confirm that you want this recording transcribed by Groq.", 400);
      const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
      if (!Object.hasOwn(formats, type)) throw new DashboardError("VOICE_FORMAT", "This audio format is not supported. Try browser voice or type your request.", 415);
      const length = request.headers.get("content-length");
      if (length && (!/^\d+$/.test(length) || Number(length) > maxVoiceBytes)) throw new DashboardError("VOICE_TOO_LARGE", "The recording is too large. Record a shorter request.", 413);
      const bytes = await boundedBytes(request.body, maxVoiceBytes, AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]));
      if (!bytes.length) throw new DashboardError("VOICE_EMPTY", "No audio was recorded. Try again.", 400);
      if (!matchesFormat(bytes, type)) throw new DashboardError("VOICE_FORMAT", "The recording could not be read. Try recording again.", 415);
      dependencies.reserve(actor.userId);
      const text = await dependencies.transcribe(new Blob([bytes], { type }), request.signal);
      return Response.json({ text }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      const known = error instanceof DashboardError ? error : new DashboardError("VOICE_UNAVAILABLE", "Voice transcription is unavailable. Sign in again or type your request.", 503);
      return Response.json({ error: { code: known.code, message: known.message } }, { status: known.status, headers: { "Cache-Control": "no-store" } });
    }
  };
}
