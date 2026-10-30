"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, FileUp, LoaderCircle } from "lucide-react";
import type { ImportResult } from "@/lib/profile-import/schemas";
import styles from "./cv-import.module.css";

export function CvImport({ disabled, onBusyChange, onImported }: {
  disabled: boolean; onBusyChange(value: boolean): void; onImported(result: ImportResult): void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<"reading" | "extracting" | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const busy = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => () => { controller.current?.abort(); controller.current = null; }, []);

  async function importCv() {
    if (!file || !consent || busy.current || disabled) return;
    busy.current = true;
    const operation = new AbortController(); controller.current = operation;
    const timer = window.setTimeout(() => operation.abort(), 60_000);
    onBusyChange(true); setPhase("reading"); setError(""); setResult(null);
    try {
      const { extractCvFile } = await import("@/lib/profile-import/files");
      const text = await extractCvFile(file);
      operation.signal.throwIfAborted();
      setPhase("extracting");
      const response = await fetch("/api/workspace/profile/import", { method: "POST", credentials: "same-origin", cache: "no-store", signal: operation.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, consent: true }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message ?? "Your CV could not be imported. Try again or enter your details manually.");
      operation.signal.throwIfAborted();
      onImported(data); setResult(data); setFile(null);
      if (input.current) input.current.value = "";
    } catch (failure) {
      if (controller.current === operation) setError(operation.signal.aborted ? "CV import took too long. Your existing form was kept. Try a simpler CV or enter your details manually." : failure instanceof Error ? failure.message : "Your CV could not be read. Enter your details manually or try another file.");
    } finally {
      window.clearTimeout(timer);
      if (controller.current === operation) { busy.current = false; setPhase(null); onBusyChange(false); }
    }
  }

  return <section className={styles.panel} aria-labelledby="cv-import-title" aria-busy={phase !== null}>
    <div className={styles.heading}><FileUp aria-hidden="true" /><div><h2 id="cv-import-title">Already have a CV?</h2><p>Give your profile a head start. Import your details, then make them yours.</p></div></div>
    <p className={styles.note}>Fills empty fields and adds new entries. Your existing details and sharing choice are kept.</p>
    <div className={styles.controls}>
      <label className={styles.file}>Your CV<input ref={input} type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" aria-describedby="cv-file-help" disabled={disabled || phase !== null}
        onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(""); setResult(null); }} /></label>
      <button className="primary-button" type="button" onClick={importCv} disabled={disabled || phase !== null || !file || !consent}>{phase ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : <FileUp aria-hidden="true" />}{phase === "reading" ? "Reading your CV…" : phase === "extracting" ? "Finding your details…" : "Fill from CV"}</button>
    </div>
    <p className={styles.note} id="cv-file-help">PDF or DOCX · Up to 5 MB · PDFs need selectable text.</p>
    <label className={styles.consent}><input type="checkbox" checked={consent} disabled={disabled || phase !== null} onChange={(event) => setConsent(event.target.checked)} /><span>I agree to Groq analyzing the extracted CV text to fill my profile.</span></label>
    <p className={styles.privacy}>The original file stays on your device. Extracted text is sent for this import and is not saved by this app. Your profile is saved only when you choose Save below.</p>
    {phase && <p className={styles.note} role="status">{phase === "reading" ? "Reading the file on your device." : "Identifying details for your review. This can take a few seconds."}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {result && <div className={styles.result} role="status"><strong>CV read. Review your details below.</strong><p>Check the dates, links and qualifications before saving your profile.</p><a href="#profile-essentials">Review the form<ArrowDown aria-hidden="true" /></a>
      {!!result.warnings.length && <ul>{result.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
    </div>}
  </section>;
}
