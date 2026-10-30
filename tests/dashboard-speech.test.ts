import { describe, expect, it } from "vitest";
import { createSpeechController, getSpeechRecognitionConstructor, type SpeechRecognitionLike, type SpeechRecognitionResultEventLike, type SpeechState } from "../src/lib/dashboard/speech";

class BrowserRecognition implements SpeechRecognitionLike {
  static instances: BrowserRecognition[] = [];
  static failStart = false;
  lang = "";
  continuous = false;
  interimResults = false;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null = null;
  stopped = 0;
  aborted = 0;
  constructor() { BrowserRecognition.instances.push(this); }
  start() { if (BrowserRecognition.failStart) throw new Error("Audio service unavailable"); }
  stop() { this.stopped++; }
  abort() { this.aborted++; }
}
function setup(supported = true) {
  BrowserRecognition.instances = [];
  BrowserRecognition.failStart = false;
  const drafts: string[] = [];
  const errors: string[] = [];
  const states: SpeechState[] = [];
  const speech = createSpeechController(supported ? BrowserRecognition : undefined, { onDraft: (value) => drafts.push(value), onError: (value) => errors.push(value), onState: (value) => states.push(value) });
  return { speech, drafts, errors, states, recognition: () => BrowserRecognition.instances.at(-1)! };
}
function heard(recognition: BrowserRecognition, parts: { text: string; final: boolean }[], resultIndex = 0) {
  recognition.onresult?.({ resultIndex, results: parts.map((part) => ({ 0: { transcript: part.text }, length: 1, isFinal: part.final })) });
}

describe("opt-in browser speech", () => {
  it("does not instantiate or start browser recognition until an explicit start", () => {
    const state = setup();
    expect(BrowserRecognition.instances).toEqual([]);
    expect(state.speech.start("Find" )).toBe(true);
    expect(state.states).toEqual(["starting"]);
    expect(state.recognition()).toMatchObject({ lang: "en-IN", interimResults: true, continuous: true });
    state.recognition().onstart?.();
    expect(state.states).toEqual(["starting", "listening"]);
  });

  it("replaces interim text and retains cumulative final text without duplication", () => {
    const state = setup();
    state.speech.start("Find");
    heard(state.recognition(), [{ text: "jobs", final: false }]);
    heard(state.recognition(), [{ text: "jobs in Mumbai", final: false }]);
    heard(state.recognition(), [{ text: "jobs in Mumbai", final: true }, { text: "with hybrid", final: false }], 0);
    heard(state.recognition(), [{ text: "jobs in Mumbai", final: true }, { text: "with hybrid work", final: true }], 1);
    expect(state.drafts).toEqual(["Find jobs", "Find jobs in Mumbai", "Find jobs in Mumbai with hybrid", "Find jobs in Mumbai with hybrid work"]);
  });

  it("keeps the transcribed draft on natural end and permits a later session", () => {
    const state = setup();
    state.speech.start("Find ");
    const first = state.recognition();
    heard(first, [{ text: "alumni", final: true }]);
    first.onend?.();
    expect(state.drafts).toEqual(["Find alumni"]);
    expect(state.states.at(-1)).toBe("idle");
    expect(state.speech.start(state.drafts[0])).toBe(true);
    heard(state.recognition(), [{ text: "in Mumbai", final: true }]);
    expect(state.drafts.at(-1)).toBe("Find alumni in Mumbai");
    expect(state.errors).toEqual([]);
  });

  it("prevents overlapping recognition and stops once while allowing the final result", () => {
    const state = setup();
    state.speech.start("");
    expect(state.speech.start("duplicate")).toBe(false);
    expect(BrowserRecognition.instances).toHaveLength(1);
    state.speech.stop();
    state.speech.stop();
    heard(state.recognition(), [{ text: "Find alumni", final: true }]);
    expect(state.recognition().stopped).toBe(1);
    expect(state.drafts).toEqual(["Find alumni"]);
    expect(state.states).toEqual(["starting", "stopping"]);
    state.recognition().onend?.();
    expect(state.states.at(-1)).toBe("idle");
  });

  it("supports prefixed recognition and leaves typing available when unsupported", () => {
    expect(getSpeechRecognitionConstructor({ webkitSpeechRecognition: BrowserRecognition })).toBe(BrowserRecognition);
    const state = setup(false);
    expect(state.speech.supported).toBe(false);
    expect(state.speech.start("Keep my draft")).toBe(false);
    expect(state.drafts).toEqual([]);
    expect(state.errors[0]).toMatch(/type/i);
  });

  it.each(["not-allowed", "service-not-allowed", "audio-capture", "no-speech", "network"])("makes %s recoverable without erasing the draft", (error) => {
    const state = setup();
    state.speech.start("Keep my draft");
    state.recognition().onerror?.({ error });
    expect(state.states.at(-1)).toBe("idle");
    expect(state.drafts).toEqual([]);
    expect(state.errors[0]).toMatch(/type|try|microphone|connection/i);
    expect(state.speech.start("Keep my draft")).toBe(true);
  });

  it("handles a synchronous start error and allows retry", () => {
    const state = setup();
    BrowserRecognition.failStart = true;
    expect(state.speech.start("Keep my draft")).toBe(false);
    expect(state.states.at(-1)).toBe("idle");
    expect(state.errors[0]).toMatch(/start|microphone/i);
    BrowserRecognition.failStart = false;
    expect(state.speech.start("Keep my draft")).toBe(true);
  });

  it("reports an empty natural end without generating a transcript", () => {
    const state = setup();
    state.speech.start("Keep my draft");
    state.recognition().onend?.();
    expect(state.drafts).toEqual([]);
    expect(state.errors[0]).toMatch(/no speech/i);
    expect(state.states.at(-1)).toBe("idle");
  });

  it("aborts recognition when typing resumes and ignores stale result callbacks", () => {
    const state = setup();
    state.speech.start("Find");
    const recognition = state.recognition();
    const lateResult = recognition.onresult;
    const lateEnd = recognition.onend;
    state.speech.abort();
    lateResult?.({ resultIndex: 0, results: [{ 0: { transcript: "stale" }, length: 1, isFinal: true }] });
    lateEnd?.();
    expect(recognition.aborted).toBe(1);
    expect(state.drafts).toEqual([]);
    expect(state.errors).toEqual([]);
    expect(state.states).toEqual(["starting", "idle"]);
  });

  it("disposes recognition without sending state updates after unmount", () => {
    const state = setup();
    state.speech.start("Find");
    const recognition = state.recognition();
    const lateStart = recognition.onstart;
    const lateError = recognition.onerror;
    state.speech.dispose();
    state.speech.dispose();
    lateStart?.();
    lateError?.({ error: "not-allowed" });
    expect(recognition.aborted).toBe(1);
    expect(recognition.onresult).toBeNull();
    expect(state.states).toEqual(["starting"]);
    expect(state.errors).toEqual([]);
    expect(state.speech.start("Find")).toBe(false);
  });
});
