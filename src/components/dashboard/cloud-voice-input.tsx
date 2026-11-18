"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Mic, LoaderCircle, Square, Keyboard } from "lucide-react";
import { browserAudioDependencies, cloudRecordingSupported, createCloudSpeechRecorder, type CloudSpeechState } from "../../lib/dashboard/cloud-speech";

const subscribe = () => () => {};
const noServerRecording = () => false;

export function CloudVoiceInput({ disabled, onTranscript, onBrowserVoice, onTypeInstead }: {
  disabled: boolean; onTranscript(text: string): void; onBrowserVoice?: () => void; onTypeInstead?: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const recorder = useRef<ReturnType<typeof createCloudSpeechRecorder> | null>(null);
  const insert = useRef(onTranscript);
  const [state, setState] = useState<CloudSpeechState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [interruption, setInterruption] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const supported = useSyncExternalStore(subscribe, cloudRecordingSupported, noServerRecording);
  useEffect(() => { insert.current = onTranscript; }, [onTranscript]);
  useEffect(() => () => { recorder.current?.dispose(); recorder.current = null; }, []);
  useEffect(() => {
    function interrupt() {
      if (!recorder.current?.interrupt()) return;
      setInterruption(state === "starting"
        ? "Microphone request cancelled when you switched apps. Choose Record when you’re ready."
        : "Recording stopped when you switched apps. Choose Transcribe to send it, or Cancel to discard it.");
    }
    const visibilityChanged = () => { if (document.visibilityState === "hidden") interrupt(); };
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("pagehide", interrupt);
    return () => { document.removeEventListener("visibilitychange", visibilityChanged); window.removeEventListener("pagehide", interrupt); };
  }, [state]);
  useEffect(() => {
    if (state !== "recording") return;
    const started = performance.now();
    const timer = window.setInterval(() => setElapsed(Math.min(60, Math.floor((performance.now() - started) / 1000))), 250);
    return () => window.clearInterval(timer);
  }, [state]);

  function open() {
    if (disabled) return;
    setError(null);
    setInterruption("");
    if (!recorder.current) recorder.current = createCloudSpeechRecorder(browserAudioDependencies(), {
      onState: setState, onError: setError,
      onTranscript: (text) => { insert.current(text); dialog.current?.close(); },
    });
    dialog.current?.showModal();
  }
  function close() { recorder.current?.cancel(); dialog.current?.close(); }
  const busy = ["starting", "stopping", "transcribing"].includes(state);
  const label = state === "recording" ? "Listening"
    : state === "starting" ? "Microphone permission"
    : state === "stopping" ? "Finishing recording"
    : state === "ready" ? "Ready to transcribe"
    : state === "transcribing" ? "Transcribing"
    : "Ready to record";
  const status = state === "recording" ? "Your microphone is on. Stop when you’re finished, or it will stop after 60 seconds."
    : state === "starting" ? "Allow microphone access when your browser asks. You can cancel or type instead."
    : state === "stopping" ? "Preparing your recording. No audio has been uploaded yet."
    : state === "ready" ? "Choose Transcribe to send this recording to Groq. You can edit the text before sending."
    : state === "transcribing" ? "Converting your recording to text. Cancel or switch to typing at any time."
    : "Record a short request. Your transcript stays a draft until you send it.";
  return <>
    <button type="button" className="command-mic" disabled={disabled || (!supported && !onBrowserVoice)} onClick={supported ? open : onBrowserVoice}
      aria-label={!supported && onBrowserVoice ? "Start browser dictation" : "Record voice with Groq"} title={supported ? "Record and transcribe voice with Groq" : onBrowserVoice ? "Use browser dictation" : "Audio recording is unavailable in this browser"}>
      <Mic size={17} aria-hidden="true" /><span className="command-button-label">Voice</span>
    </button>
    <dialog ref={dialog} className="cloud-voice-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-privacy`} onClose={() => recorder.current?.cancel()}>
      <h2 id={`${id}-title`}>Say your next move.</h2>
      <p id={`${id}-privacy`}>Your microphone starts only when you choose Record. Choose Transcribe to send this recording to Groq for speech-to-text. Audio is processed in memory by this app and is not saved to your profile. Groq&apos;s data policies apply.</p>
      <div className="cloud-voice-status" data-state={state} role="status" aria-live="polite">
        <span className="cloud-voice-state-icon" aria-hidden="true">{busy ? <LoaderCircle size={22} className="command-spinner" /> : <Mic size={22} />}</span>
        <div><strong>{label}</strong><p>{status}</p></div>
      </div>
      {["recording", "stopping", "ready"].includes(state) && <p className="cloud-voice-timer" role="timer" aria-label="Recorded time" aria-live="off"><span>{String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}</span> / 01:00</p>}
      {interruption && <p className="cloud-voice-interruption" role="status">{interruption}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="cloud-voice-actions">
        {state === "recording" ? <button type="button" className="primary-button" onClick={() => recorder.current?.stop()}><Square size={16} aria-hidden="true" />Stop recording</button>
          : <button type="button" className="primary-button" disabled={busy} onClick={() => { setError(null); setInterruption(""); setElapsed(0); void recorder.current?.start(); }}>{state === "ready" ? "Record again" : "Record"}</button>}
        {state === "ready" && <button type="button" className="primary-button" onClick={() => { setError(null); setInterruption(""); void recorder.current?.transcribe(); }}>Transcribe</button>}
        <button type="button" className="subtle-button" onClick={close}>{state === "transcribing" ? "Cancel transcription" : "Cancel"}</button>
      </div>
      <button type="button" className="cloud-voice-type text-action" onClick={() => { close(); onTypeInstead?.(); }}><Keyboard size={17} aria-hidden="true" />Type instead</button>
      <p className="cloud-voice-note">Maximum 60 seconds · Uses your app&apos;s Groq transcription quota · Text stays a draft.</p>
      {onBrowserVoice && <button type="button" className="text-action" disabled={busy || state === "recording"} onClick={() => { close(); onBrowserVoice(); }}>Use browser dictation instead</button>}
    </dialog>
  </>;
}
