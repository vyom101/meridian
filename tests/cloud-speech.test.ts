import { describe, expect, it, vi } from "vitest";
import { browserAudioDependencies, createCloudSpeechRecorder, type AudioRecorder } from "../src/lib/dashboard/cloud-speech";

function fixture() {
  let callbacks!: { data(blob: Blob): void; stopped(): void; error(): void };
  let stoppedTracks = 0;
  let uploaded = 0;
  let mediaRequests = 0;
  let stopTimer!: () => void;
  const transcripts: string[] = [];
  const errors: string[] = [];
  const states: string[] = [];
  const stream = { getTracks: () => [{ stop() { stoppedTracks++; } }] } as unknown as MediaStream;
  const recorder: AudioRecorder = { mimeType: "audio/webm", start() {}, stop() { callbacks.data(new Blob(["audio"], { type: "audio/webm" })); callbacks.stopped(); }, detach() {} };
  const api = createCloudSpeechRecorder({
    getStream: async () => { mediaRequests++; return stream; },
    createRecorder: (_stream, handlers) => { callbacks = handlers; return recorder; },
    transcribe: async (blob) => { expect(await blob.text()).toBe("audio"); uploaded++; return "Find jobs"; },
    schedule: (fn) => { stopTimer = fn; return () => {}; },
  }, { onState: (state) => states.push(state), onError: (error) => errors.push(error), onTranscript: (text) => transcripts.push(text) });
  return { api, stream, recorder, states, errors, transcripts, mediaRequests: () => mediaRequests, uploads: () => uploaded, stoppedTracks: () => stoppedTracks, timeLimit: () => stopTimer() };
}
describe("explicit cloud voice recording", () => {
  it("stops the microphone immediately on interruption while retaining audio for explicit transcription", async () => {
    let stoppedTracks = 0, uploads = 0;
    let handlers!: { data(blob: Blob): void; stopped(): void; error(): void };
    const states: string[] = [];
    const stream = { getTracks: () => [{ stop() { stoppedTracks++; } }] } as unknown as MediaStream;
    const controller = createCloudSpeechRecorder({ getStream: async () => stream, createRecorder: (_stream, callbacks) => {
      handlers = callbacks;
      return { mimeType: "audio/webm", start() {}, stop() {}, detach() {} };
    }, transcribe: async () => { uploads++; return "Find jobs"; } }, { onState: (state) => states.push(state), onError: () => {}, onTranscript: () => {} });
    await controller.start();
    expect("interrupt" in controller).toBe(true);
    if (!("interrupt" in controller) || typeof controller.interrupt !== "function") return;
    expect(controller.interrupt()).toBe(true);
    expect(stoppedTracks).toBe(1);
    expect(uploads).toBe(0);
    handlers.data(new Blob(["audio"])); handlers.stopped();
    expect(states.at(-1)).toBe("ready");
    await controller.transcribe();
    expect(uploads).toBe(1); expect(stoppedTracks).toBe(1);
  });

  it("does not start recording after a pending permission request was interrupted", async () => {
    const f = fixture(); let grant!: (stream: MediaStream) => void;
    const createRecorder = vi.fn(() => f.recorder);
    const controller = createCloudSpeechRecorder({ getStream: () => new Promise((resolve) => { grant = resolve; }), createRecorder, transcribe: async () => "never" }, { onState: () => {}, onError: () => {}, onTranscript: () => {} });
    const pending = controller.start();
    expect("interrupt" in controller).toBe(true);
    if ("interrupt" in controller && typeof controller.interrupt === "function") controller.interrupt();
    grant(f.stream); await pending;
    expect(createRecorder).not.toHaveBeenCalled(); expect(f.stoppedTracks()).toBe(1);
  });

  it("reports a useful voice-service error for an HTML failure response", async () => {
    const stub = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>Service unavailable</html>", { status: 503, headers: { "content-type": "text/html" } }));
    try { await expect(browserAudioDependencies().transcribe(new Blob(["audio"], { type: "audio/webm" }), new AbortController().signal)).rejects.toThrow(/transcription.*try again|type.*request/i); }
    finally { stub.mockRestore(); }
  });

  it("explains network failures without exposing a raw fetch error", async () => {
    const stub = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    try { await expect(browserAudioDependencies().transcribe(new Blob(["audio"], { type: "audio/webm" }), new AbortController().signal)).rejects.toThrow(/connection|internet/i); }
    finally { stub.mockRestore(); }
  });

  it("explains a transcription timeout without exposing the raw abort reason", async () => {
    const timeout = new AbortController();
    const reason = new DOMException("signal timed out", "TimeoutError");
    const stub = vi.spyOn(globalThis, "fetch").mockImplementation(async () => { timeout.abort(reason); throw reason; });
    try {
      const failure = browserAudioDependencies().transcribe(new Blob(["audio"], { type: "audio/webm" }), timeout.signal);
      await expect(failure).rejects.toThrow(/took too long/i);
      await expect(failure).rejects.not.toThrow(/signal timed out/i);
    } finally { stub.mockRestore(); }
  });

  it("still rethrows a user cancellation so the recorder can ignore it", async () => {
    const cancel = new AbortController();
    const stub = vi.spyOn(globalThis, "fetch").mockImplementation(async () => { cancel.abort(); throw new DOMException("aborted", "AbortError"); });
    try { await expect(browserAudioDependencies().transcribe(new Blob(["audio"], { type: "audio/webm" }), cancel.signal)).rejects.toMatchObject({ name: "AbortError" }); }
    finally { stub.mockRestore(); }
  });

  it("only captures on Record and only uploads on Transcribe", async () => {
    const f = fixture();
    expect(f.mediaRequests()).toBe(0);
    await f.api.start();
    expect(f.mediaRequests()).toBe(1);
    f.api.stop();
    expect(f.uploads()).toBe(0);
    expect(f.stoppedTracks()).toBe(1);
    await f.api.transcribe();
    expect(f.uploads()).toBe(1);
    expect(f.transcripts).toEqual(["Find jobs"]);
    expect(f.states).toEqual(["starting", "recording", "stopping", "ready", "transcribing", "idle"]);
  });
  it("stops at the time limit without sending audio", async () => {
    const f = fixture(); await f.api.start(); f.timeLimit();
    expect(f.states.at(-1)).toBe("ready");
    expect(f.uploads()).toBe(0);
    expect(f.stoppedTracks()).toBe(1);
  });
  it("discards captured audio on cancel and prevents a later upload", async () => {
    const f = fixture(); await f.api.start(); f.api.stop(); f.api.cancel(); await f.api.transcribe();
    expect(f.uploads()).toBe(0); expect(f.transcripts).toEqual([]);
  });
  it("ignores pending microphone permission results after unmount and releases the stream", async () => {
    const f = fixture();
    let resolve!: (stream: MediaStream) => void;
    const pending = new Promise<MediaStream>((done) => { resolve = done; });
    const states: string[] = [];
    const controller = createCloudSpeechRecorder({ getStream: () => pending, createRecorder: () => { throw Error("must not start"); }, transcribe: async () => "never" }, {
      onState: (state) => states.push(state), onError: () => {}, onTranscript: () => {},
    });
    const start = controller.start(); controller.dispose(); resolve(f.stream); await start;
    expect(f.stoppedTracks()).toBe(1); expect(states).toEqual(["starting"]);
  });
  it("cancels an in-flight transcription without inserting late results", async () => {
    const f = fixture(); let finish!: (text: string) => void; let signal!: AbortSignal;
    const controller = createCloudSpeechRecorder({ getStream: async () => f.stream, createRecorder: (_stream, handlers) => ({
      mimeType: "audio/webm", start() {}, stop() { handlers.data(new Blob(["audio"])); handlers.stopped(); }, detach() {},
    }), transcribe: async (_audio, value) => { signal = value; return new Promise<string>((resolve) => { finish = resolve; }); } }, {
      onState: () => {}, onError: () => {}, onTranscript: (text) => f.transcripts.push(text),
    });
    await controller.start(); controller.stop(); const upload = controller.transcribe(); controller.cancel(); finish("stale"); await upload;
    expect(signal.aborted).toBe(true); expect(f.transcripts).toEqual([]);
  });
  it("discards oversized audio and releases the microphone without an upload", async () => {
    const f = fixture();
    const errors: string[] = [];
    let chunk!: (blob: Blob) => void;
    const controller = createCloudSpeechRecorder({ getStream: async () => f.stream, createRecorder: (_stream, handlers) => {
      chunk = handlers.data;
      return { mimeType: "audio/webm", start() {}, stop() {}, detach() {} };
    }, transcribe: async () => { throw Error("must not upload"); } }, { onState: () => {}, onError: (message) => errors.push(message), onTranscript: () => {} });
    await controller.start(); chunk(new Blob([new Uint8Array(1_048_577)])); await controller.transcribe();
    expect(f.stoppedTracks()).toBe(1); expect(errors[0]).toMatch(/too large/);
    controller.dispose();
  });

  it("retains a recording for explicit retry after a provider failure", async () => {
    const f = fixture(); let attempts = 0; const states: string[] = [];
    const controller = createCloudSpeechRecorder({ getStream: async () => f.stream, createRecorder: (_stream, handlers) => ({
      mimeType: "audio/webm", start() {}, stop() { handlers.data(new Blob(["audio"])); handlers.stopped(); }, detach() {},
    }), transcribe: async () => { if (++attempts === 1) throw Error("Provider quota reached"); return "Find jobs"; } }, {
      onState: (value) => states.push(value), onError: () => {}, onTranscript: (text) => f.transcripts.push(text),
    });
    await controller.start(); controller.stop(); await controller.transcribe();
    expect(states.at(-1)).toBe("ready"); expect(attempts).toBe(1); expect(f.transcripts).toEqual([]);
    await controller.transcribe(); expect(attempts).toBe(2); expect(f.transcripts).toEqual(["Find jobs"]);
  });
});
