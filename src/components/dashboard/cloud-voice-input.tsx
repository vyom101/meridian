"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Mic, LoaderCircle } from "lucide-react";
import { browserAudioDependencies, cloudRecordingSupported, createCloudSpeechRecorder, type CloudSpeechState } from "../../lib/dashboard/cloud-speech";

const subscribe = () => () => {};
const noServerRecording = () => false;

export function CloudVoiceInput({ disabled, onTranscript, onBrowserVoice }: {
  disabled: boolean; onTranscript(text: string): void; onBrowserVoice?: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const recorder = useRef<ReturnType<typeof createCloudSpeechRecorder> | null>(null);
  const insert = useRef(onTranscript);
  const [state, setState] = useState<CloudSpeechState>("idle");
  const [error, setError] = useState<string | null>(null);
  const supported = useSyncExternalStore(subscribe, cloudRecordingSupported, noServerRecording);
  useEffect(() => { insert.current = onTranscript; }, [onTranscript]);
  useEffect(() => () => { recorder.current?.dispose(); recorder.current = null; }, []);

  function open() {
    if (disabled) return;
    setError(null);
    if (!recorder.current) recorder.current = createCloudSpeechRecorder(browserAudioDependencies(), {
      onState: setState, onError: setError,
      onTranscript: (text) => { insert.current(text); dialog.current?.close(); },
    });
    dialog.current?.showModal();
  }
  function close() { recorder.current?.cancel(); dialog.current?.close(); }
  const busy = ["starting", "stopping", "transcribing"].includes(state);
  const status = state === "recording" ? "Recording… stops automatically after 60 seconds."
    : state === "starting" ? "Waiting for microphone permission…"
    : state === "stopping" ? "Finishing your recording…"
    : state === "ready" ? "Recording ready. Choose Transcribe to upload it to Groq."
    : state === "transcribing" ? "Transcribing with Groq…"
    : "Record a short request, then review the transcript before sending.";
  return <>
    <button type="button" className="command-mic" disabled={disabled || (!supported && !onBrowserVoice)} onClick={supported ? open : onBrowserVoice}
      aria-label={!supported && onBrowserVoice ? "Start browser dictation" : "Record voice with Groq"} title={supported ? "Record and transcribe voice with Groq" : onBrowserVoice ? "Use browser dictation" : "Audio recording is unavailable in this browser"}>
      <Mic size={17} aria-hidden="true" /><span className="command-button-label">Voice</span>
    </button>
    <dialog ref={dialog} className="cloud-voice-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-privacy`} onClose={() => recorder.current?.cancel()}>
      <h2 id={`${id}-title`}>Say your next move.</h2>
      <p id={`${id}-privacy`}>Your microphone starts only when you choose Record. Choose Transcribe to send this recording to Groq for speech-to-text. Audio is processed in memory by this app and is not saved to your profile. Groq&apos;s data policies apply.</p>
      <p className="cloud-voice-status" role="status" aria-live="polite">{busy && <LoaderCircle size={16} className="command-spinner" aria-hidden="true" />}{status}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="cloud-voice-actions">
        {state === "recording" ? <button type="button" className="primary-button" onClick={() => recorder.current?.stop()}>Stop recording</button>
          : <button type="button" className="primary-button" disabled={busy} onClick={() => { setError(null); void recorder.current?.start(); }}>{state === "ready" ? "Record again" : "Record"}</button>}
        {state === "ready" && <button type="button" className="primary-button" onClick={() => { setError(null); void recorder.current?.transcribe(); }}>Transcribe</button>}
        <button type="button" className="subtle-button" onClick={close}>{state === "transcribing" ? "Cancel transcription" : "Cancel"}</button>
      </div>
      <p className="cloud-voice-note">Maximum 60 seconds · Uses your app&apos;s Groq transcription quota · Text stays a draft.</p>
      {onBrowserVoice && <button type="button" className="text-action" disabled={busy || state === "recording"} onClick={() => { close(); onBrowserVoice(); }}>Use browser dictation instead</button>}
    </dialog>
  </>;
}
