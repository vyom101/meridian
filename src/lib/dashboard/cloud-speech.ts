export type CloudSpeechState = "idle" | "starting" | "recording" | "stopping" | "ready" | "transcribing";
export type AudioRecorder = { mimeType: string; start(): void; stop(): void; detach(): void };
type Handlers = { data(blob: Blob): void; stopped(): void; error(): void };
type Dependencies = {
  getStream(): Promise<MediaStream>;
  createRecorder(stream: MediaStream, handlers: Handlers): AudioRecorder;
  transcribe(audio: Blob, signal: AbortSignal): Promise<string>;
  schedule?(callback: () => void): () => void;
};
const maxBytes = 1_048_576;
export const cloudRecordingSupported = () => typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined";

export function browserAudioDependencies(): Dependencies {
  return {
    getStream: () => navigator.mediaDevices.getUserMedia({ audio: true }),
    createRecorder(stream, handlers) {
      const mimeType = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw Error("Audio recording is unavailable in this browser. Use browser voice or type your request.");
      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000 });
      recorder.ondataavailable = (event) => handlers.data(event.data);
      recorder.onstop = handlers.stopped;
      recorder.onerror = handlers.error;
      return { mimeType: recorder.mimeType, start: () => recorder.start(1000), stop: () => recorder.stop(), detach() { recorder.ondataavailable = null; recorder.onstop = null; recorder.onerror = null; } };
    },
    async transcribe(audio, signal) {
      // The recorder combines user cancellation with a deadline. Cancellation is
      // rethrown untouched (the recorder ignores it); a deadline is explained.
      const aborted = (error: unknown) => signal.reason instanceof DOMException && signal.reason.name === "TimeoutError"
        ? Error("Transcription took too long. Retry with a shorter recording, or type your request.") : error;
      let response: Response;
      try {
        response = await fetch("/api/dashboard/voice", { method: "POST", credentials: "same-origin", cache: "no-store", signal,
          headers: { "content-type": audio.type.split(";")[0], "x-audio-consent": "groq" }, body: audio });
      } catch (error) {
        if (signal.aborted) throw aborted(error);
        throw Error("Could not reach voice transcription. Check your internet connection, then retry or type your request.");
      }
      const result = await response.json().catch(() => null);
      if (signal.aborted) throw aborted(signal.reason);
      if (!response.ok || !result) throw Error(typeof result?.error?.message === "string" ? result.error.message : "Voice transcription is unavailable. Try again or type your request.");
      if (typeof result.text !== "string" || !result.text.trim() || result.text.length > 2000) throw Error("No usable speech was returned. Try a shorter recording.");
      return result.text.trim();
    },
  };
}

/** Recording and upload are separate explicit actions; never dispatches commands. */
export function createCloudSpeechRecorder(dependencies: Dependencies, callbacks: {
  onState(state: CloudSpeechState): void; onError(message: string): void; onTranscript(text: string): void;
}) {
  let state: CloudSpeechState = "idle";
  let disposed = false;
  let version = 0;
  let stream: MediaStream | null = null;
  let recorder: AudioRecorder | null = null;
  let chunks: Blob[] = [];
  let size = 0;
  let audio: Blob | null = null;
  let cancelTimer: (() => void) | undefined;
  let upload: AbortController | null = null;
  const setState = (value: CloudSpeechState) => { state = value; if (!disposed) callbacks.onState(value); };
  function releaseTracks() { stream?.getTracks().forEach((track) => track.stop()); stream = null; }
  function release(stopRecorder = true) {
    cancelTimer?.(); cancelTimer = undefined;
    if (recorder) { const previous = recorder; recorder = null; previous.detach(); if (stopRecorder) { try { previous.stop(); } catch { /* Already stopped. */ } } }
    releaseTracks();
  }
  function cancel() {
    version++; upload?.abort(); upload = null; release(); chunks = []; size = 0; audio = null;
    setState("idle");
  }
  function fail(message: string) { cancel(); if (!disposed) callbacks.onError(message); }
  function stop() {
    if (disposed || state !== "recording") return;
    cancelTimer?.(); cancelTimer = undefined;
    setState("stopping");
    try { recorder?.stop(); } catch { fail("The recording could not finish. Please record again."); }
    // MediaRecorder's final data/stop events are asynchronous. Release the mic
    // now, while keeping the handlers attached to collect that final audio.
    releaseTracks();
  }
  return {
    async start() {
      if (disposed || !["idle", "ready"].includes(state)) return;
      const attempt = ++version;
      audio = null; chunks = []; size = 0;
      setState("starting");
      try {
        const captured = await dependencies.getStream();
        if (disposed || attempt !== version) { captured.getTracks().forEach((track) => track.stop()); return; }
        stream = captured;
        const active = () => !disposed && attempt === version;
        recorder = dependencies.createRecorder(captured, {
          data(blob) { if (!active()) return; size += blob.size; if (size > maxBytes) { fail("The recording is too large. Record a shorter request."); return; } if (blob.size) chunks.push(blob); },
          stopped() {
            if (!active()) return;
            const type = recorder?.mimeType.split(";")[0] ?? "audio/webm";
            release(false);
            if (!size) { fail("No audio was recorded. Please try again."); return; }
            audio = new Blob(chunks, { type }); chunks = []; size = 0;
            setState("ready");
          },
          error() { if (active()) fail("The microphone recording failed. Check access and try again."); },
        });
        recorder.start();
        setState("recording");
        cancelTimer = dependencies.schedule ? dependencies.schedule(stop) : (() => { const timer = setTimeout(stop, 60_000); return () => clearTimeout(timer); })();
      } catch (error) {
        if (disposed || attempt !== version) return;
        fail(error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name)
          ? "Microphone access was denied. Allow it in your browser and try again."
          : "The microphone could not start. Check its connection and browser permissions.");
      }
    },
    stop,
    interrupt() {
      if (disposed) return false;
      if (state === "starting") { cancel(); return true; }
      if (state === "recording") { stop(); return true; }
      return false;
    },
    async transcribe() {
      if (disposed || state !== "ready" || !audio) return;
      const attempt = version;
      upload = new AbortController();
      setState("transcribing");
      try {
        const text = await dependencies.transcribe(audio, AbortSignal.any([upload.signal, AbortSignal.timeout(40_000)]));
        if (disposed || attempt !== version) return;
        callbacks.onTranscript(text);
        cancel();
      } catch (error) {
        if (disposed || attempt !== version) return;
        upload = null; setState("ready");
        callbacks.onError(error instanceof Error ? error.message : "Transcription failed. Please try again.");
      }
    },
    cancel,
    dispose() { disposed = true; cancel(); },
  };
}
