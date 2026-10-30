import { describe, expect, it } from "vitest";
import { createVoiceHandler, createGroqTranscriber, createVoiceBudget } from "../src/lib/dashboard/voice-transcription";

const audio = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
const request = (body: BodyInit = audio, headers: Record<string, string | undefined> = {}) => new Request("http://127.0.0.1:3000/api/dashboard/voice", {
  method: "POST", headers: { origin: "http://127.0.0.1:3000", "content-type": "audio/webm", "x-audio-consent": "groq", ...Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string] => entry[1] !== undefined)) }, body,
});
function setup() {
  const sent: Blob[] = [];
  const handler = createVoiceHandler({ requireSession: async () => ({ userId: "student-one" }), reserve: createVoiceBudget(),
    transcribe: async (blob) => { sent.push(blob); return "Find hybrid jobs in Mumbai"; } });
  return { handler, sent };
}
describe("explicit authenticated voice uploads", () => {
  it("returns a draft transcription without storing audio or dispatching an agent", async () => {
    const { handler, sent } = setup();
    const response = await handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "Find hybrid jobs in Mumbai" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(sent).toHaveLength(1);
    expect(new Uint8Array(await sent[0].arrayBuffer())).toEqual(audio);
  });
  it.each([
    { headers: { origin: "https://attacker.example" }, body: audio, status: 403 },
    { headers: { "x-audio-consent": "" }, body: audio, status: 400 },
    { headers: { "content-type": "text/plain" }, body: audio, status: 415 },
    { headers: {}, body: new Uint8Array(), status: 400 },
    { headers: {}, body: new Uint8Array([1, 2, 3, 4]), status: 415 },
    { headers: {}, body: new Uint8Array(1_048_577), status: 413 },
  ])("rejects invalid uploads before using provider quota ($status)", async ({ headers, body, status }) => {
    const { handler, sent } = setup();
    expect((await handler(request(body, headers))).status).toBe(status);
    expect(sent).toEqual([]);
  });
  it("rejects an unsigned session before reading or transcribing audio", async () => {
    const handler = createVoiceHandler({ requireSession: async () => { throw Error("private session detail"); }, reserve: createVoiceBudget(), transcribe: async () => { throw Error("must not run"); } });
    const response = await handler(request());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private session detail");
  });
  it("bounds each account's attempts without mixing their budgets", () => {
    const reserve = createVoiceBudget();
    for (let i = 0; i < 20; i++) reserve("a");
    expect(() => reserve("a")).toThrow(/limit/i);
    expect(() => reserve("b")).not.toThrow();
  });
});

describe("Groq Whisper transport", () => {
  it("sends exactly one fixed-model multipart request and validates the response", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const transcribe = createGroqTranscriber({ apiKey: "test-key", fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      return Response.json({ text: "Find jobs", duration: 3 });
    } });
    expect(await transcribe(new Blob([audio], { type: "audio/webm" }), new AbortController().signal)).toBe("Find jobs");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    const body = calls[0].init!.body as FormData;
    expect(body.get("model")).toBe("whisper-large-v3-turbo");
    expect(body.get("response_format")).toBe("verbose_json");
    expect((body.get("file") as File).name).toBe("voice.webm");
    expect(calls[0].init).toMatchObject({ redirect: "error", cache: "no-store" });
  });
  it.each([429, 500])("does not retry provider error %s or expose its details", async (status) => {
    let calls = 0;
    const transcribe = createGroqTranscriber({ apiKey: "test", fetch: async () => { calls++; return new Response("private-key-provider-detail", { status }); } });
    await expect(transcribe(new Blob([audio]), new AbortController().signal)).rejects.toThrow(/transcription|limit/i);
    expect(calls).toBe(1);
  });
  it.each([{ text: "", duration: 1 }, { text: "x".repeat(2001), duration: 1 }, { text: "too long", duration: 120 }])("rejects invalid transcript data", async (result) => {
    const transcribe = createGroqTranscriber({ apiKey: "test", fetch: async () => Response.json(result) });
    await expect(transcribe(new Blob([audio]), new AbortController().signal)).rejects.toThrow();
  });
});
