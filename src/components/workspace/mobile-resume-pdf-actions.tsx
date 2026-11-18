"use client";

import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { ArrowDownToLine, ExternalLink, LoaderCircle, Share2 } from "lucide-react";
import { canShareResumePdf, loadSavedResumePdf, shareResumePdf, type PdfVersion } from "../../lib/resumes/client-pdf";
import styles from "./resume-editor.module.css";

const phoneQuery = "(max-width: 700px), (pointer: coarse) and (max-height: 700px)";
function subscribePhone(listener: () => void) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
const isPhone = () => window.matchMedia(phoneQuery).matches;
const notOnServer = () => false;
type Props = { applicationId: string; version: PdfVersion; disabled: boolean };

export function MobileResumePdfActions(props: Props) {
  const phone = useSyncExternalStore(subscribePhone, isPhone, notOnServer);
  return phone ? <PreparedPdfActions key={`${props.applicationId}:${props.version.id}`} {...props} /> : null;
}

function PreparedPdfActions({ applicationId, version, disabled }: Props) {
  const descriptionId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void loadSavedResumePdf(applicationId, { id: version.id, version: version.version }, controller.signal).then((pdf) => {
      if (!controller.signal.aborted) setFile(pdf);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : "The saved PDF could not be prepared. Please retry.");
    });
    return () => controller.abort();
  }, [applicationId, version.id, version.version, attempt]);

  function openFile(mode: "save" | "open") {
    if (!file || disabled || sharing) return;
    setActionError("");
    try {
      const url = URL.createObjectURL(file);
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        if (mode === "save") anchor.download = file.name;
        else { anchor.target = "_blank"; anchor.rel = "noopener noreferrer"; }
        document.body.appendChild(anchor);
        try { anchor.click(); } finally { anchor.remove(); }
      } finally { window.setTimeout(() => URL.revokeObjectURL(url), 60_000); }
      setMessage(mode === "save" ? "Download requested. Look in Downloads or Files for your PDF." : "Opening the PDF in a new tab. If your browser cannot display it, use Save PDF.");
    } catch { setActionError("The PDF could not be opened. Please try again."); }
  }
  async function share() {
    if (!file || disabled || sharing) return;
    setSharing(true); setActionError(""); setMessage("");
    try {
      const result = await shareResumePdf(file);
      setMessage(result === "cancelled" ? "Sharing cancelled. Your saved PDF is still available." : "PDF passed to the selected app.");
    } catch (error) { setActionError(error instanceof Error ? error.message : "Use Save PDF, then share it from Files."); }
    finally { setSharing(false); }
  }
  const shareSupported = file ? canShareResumePdf(file) : true;
  const unavailable = disabled || !file || sharing;
  return <div className={styles.mobilePdfActions} aria-label={`PDF actions for saved version ${version.version}`}>
    <p className={styles.pdfStatus} role="status" aria-live="polite">
      {!file && !failure && <LoaderCircle size={16} className="command-spinner" aria-hidden="true" />}
      {file ? `Saved version ${version.version} · PDF ready` : failure ? "PDF needs another try" : `Preparing saved version ${version.version}…`}
    </p>
    <div className={styles.pdfButtons} aria-describedby={descriptionId}>
      <button className="primary-button" type="button" disabled={unavailable} onClick={() => openFile("save")}><ArrowDownToLine aria-hidden="true" />Save PDF</button>
      <button className="subtle-button" type="button" disabled={unavailable} onClick={() => openFile("open")} aria-label={`Open saved PDF version ${version.version}`}><ExternalLink aria-hidden="true" />Open</button>
      <button className="subtle-button" type="button" disabled={unavailable || !shareSupported} onClick={share}><Share2 aria-hidden="true" />{sharing ? "Sharing…" : "Share"}</button>
    </div>
    <p id={descriptionId} className={styles.hint}>{shareSupported ? "These actions use this saved version. Save a new version to include your latest edits." : "File sharing is unavailable here. Use Save PDF, then share it from Downloads or Files."}</p>
    {failure && <><p className={styles.error} role="alert">{failure}</p><button className="subtle-button" type="button" disabled={disabled} onClick={() => { setFailure(""); setAttempt((value) => value + 1); }}>Retry PDF</button></>}
    {actionError && <p className={styles.error} role="alert">{actionError}</p>}
    <p className={styles.status} role="status" aria-live="polite">{message}</p>
  </div>;
}
