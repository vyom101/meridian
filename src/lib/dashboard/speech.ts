export type SpeechState = "idle" | "starting" | "listening" | "stopping";
export type SpeechRecognitionResultEventLike = {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; length: number; [index: number]: { transcript: string } }>;
};
export type SpeechRecognitionLike = {
  lang: string; continuous: boolean; interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  start(): void; stop(): void; abort(): void;
};
export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
export type SpeechController = {
  supported: boolean;
  start(draft: string): boolean;
  stop(): void;
  abort(): void;
  dispose(): void;
};

export function getSpeechRecognitionConstructor(scope: { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor }): SpeechRecognitionConstructor | undefined {
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

const noSpeech = "No speech was detected. Try the microphone again or type your request.";
function recognitionError(code: string) {
  if (code === "not-allowed" || code === "service-not-allowed") return "Microphone access was denied. Allow access in your browser, or type your request.";
  if (code === "audio-capture") return "Your microphone is unavailable. Check its connection, or type your request.";
  if (code === "no-speech") return noSpeech;
  if (code === "network") return "The speech connection was interrupted. Try the microphone again or keep typing.";
  return "Voice input could not continue. Try the microphone again or type your request.";
}

/** Owns a single opt-in recognition session; callbacks never submit commands. */
export function createSpeechController(
  Recognition: SpeechRecognitionConstructor | undefined,
  callbacks: { onDraft(value: string): void; onState(value: SpeechState): void; onError(message: string): void },
): SpeechController {
  let current: SpeechRecognitionLike | null = null;
  let state: SpeechState = "idle";
  let disposed = false;

  function setState(next: SpeechState) {
    state = next;
    if (!disposed) callbacks.onState(next);
  }
  function detach(recognition: SpeechRecognitionLike) {
    recognition.onstart = null;
    recognition.onend = null;
    recognition.onerror = null;
    recognition.onresult = null;
    if (current === recognition) current = null;
  }
  function release() {
    const recognition = current;
    if (!recognition) return;
    detach(recognition);
    try { recognition.abort(); } catch { /* Already ended in the browser. */ }
  }

  return {
    supported: Boolean(Recognition),
    start(draft) {
      if (disposed || current || state !== "idle") return false;
      if (!Recognition) {
        callbacks.onError("Voice input is unavailable in this browser. You can type your request below.");
        return false;
      }
      let heardSpeech = false;
      try {
        const recognition = new Recognition();
        current = recognition;
        const active = () => !disposed && current === recognition;
        recognition.lang = "en-IN";
        recognition.interimResults = true;
        recognition.continuous = true;
        recognition.onstart = () => { if (active() && state !== "stopping") setState("listening"); };
        recognition.onresult = (event) => {
          if (!active()) return;
          // The browser returns a cumulative list. Rebuild it instead of
          // appending resultIndex changes, which can repeat interim/final text.
          const parts: string[] = [];
          for (let index = 0; index < event.results.length; index++) {
            const text = event.results[index]?.[0]?.transcript.trim();
            if (text) parts.push(text);
          }
          const transcript = parts.join(" ");
          if (!transcript) return;
          heardSpeech = true;
          callbacks.onDraft(draft + (draft && !/\s$/.test(draft) ? " " : "") + transcript);
        };
        recognition.onend = () => {
          if (!active()) return;
          const stopped = state === "stopping";
          detach(recognition);
          setState("idle");
          if (!heardSpeech && !stopped) callbacks.onError(noSpeech);
        };
        recognition.onerror = (event) => {
          if (!active()) return;
          release();
          setState("idle");
          if (event.error !== "aborted") callbacks.onError(recognitionError(event.error));
        };
        setState("starting");
        recognition.start();
        return true;
      } catch {
        release();
        setState("idle");
        callbacks.onError("Voice input could not start. Try the microphone again or type your request.");
        return false;
      }
    },
    stop() {
      if (disposed || !current || state === "stopping") return;
      setState("stopping");
      try { current.stop(); } catch {
        release();
        setState("idle");
        callbacks.onError("Voice input could not stop cleanly. Your draft is saved; keep typing or try again.");
      }
    },
    abort() {
      if (disposed || !current) return;
      release();
      setState("idle");
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
    },
  };
}
