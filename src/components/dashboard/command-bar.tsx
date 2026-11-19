"use client";

import { ArrowUpRight, AudioLines, Check, CircleAlert, CornerDownRight, Download, FileText, LoaderCircle, MessageSquarePlus, MessageSquareText, Mic, RotateCcw, Square, X } from "lucide-react";
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from "react";
import type { TailoredCv } from "../../db/schema/profile-types";
import { DashboardStreamError, readDashboardCommandStream } from "../../lib/dashboard/command-stream";
import { createSpeechController, getSpeechRecognitionConstructor, type SpeechController, type SpeechState } from "../../lib/dashboard/speech";
import type { DashboardCommandItem, DashboardCommandResult, DashboardMode, DashboardRole } from "../../lib/dashboard/types";
import { SaveJobButton } from "../workspace/application-controls";
import { ResumeLauncher } from "../workspace/resume-launcher";
import { CvDraftActions } from "../workspace/cv-draft-actions";
import { CloudVoiceInput } from "./cloud-voice-input";
import { CampusProposalReview } from "@/components/campus/proposal-review";

const maxCommandLength = 2000;

export type CommandBarHandle = { focus(): void; submit(text: string, jobId?: string): void };
export type CommandBarProps = {
  role: DashboardRole; mode: DashboardMode; actorName: string; prompts: string[];
  onResult?: (result: DashboardCommandResult) => void;
};

export function getSafeResultHref(href: string | undefined, mode: DashboardMode): string | undefined {
  if (!href || mode === "demo" || /[\u0000- ]|%0[ad]/i.test(href)) return undefined;
  try {
    const url = new URL(href);
    if (!["http:", "https:", "mailto:"].includes(url.protocol) || url.username || url.password) return undefined;
    if (url.protocol === "mailto:" && !url.pathname.includes("@")) return undefined;
    return href;
  } catch { return undefined; }
}

function ResultSources({ sources, mode }: { sources: DashboardCommandItem["sources"]; mode: DashboardMode }) {
  const safe = (sources ?? []).flatMap((source) => {
    const href = getSafeResultHref(source.url, mode);
    return href && /^https?:/i.test(href) ? [{ ...source, href, host: new URL(href).hostname }] : [];
  });
  if (!safe.length) return null;
  return <details className="assistant-item-detail"><summary>Sources ({safe.length})</summary>{safe.map((source, index) => <div key={`${source.href}:${index}`}><a className="text-action" href={source.href} target="_blank" rel="noopener noreferrer">{source.title} · {source.host}<ArrowUpRight size={14} aria-hidden="true" /></a>{source.quote && <p className="assistant-item-detail">{source.quote}</p>}</div>)}</details>;
}

export function formatResumeText(resume: TailoredCv, actorName: string): string {
  const sections = [actorName + "\n" + resume.target_role, "SUMMARY\n" + resume.summary];
  const skills = Object.entries(resume.skills_categorized).filter(([, values]) => values.length > 0).map(([category, values]) => `${category}: ${values.join(", ")}`);
  if (skills.length) sections.push("SKILLS\n" + skills.join("\n"));
  if (resume.experience.length) sections.push("EXPERIENCE\n" + resume.experience.map((item) => `${item.title} | ${item.company} | ${item.start_date} – ${item.end_date ?? "Present"}\n${item.bullets.map((bullet) => `- ${bullet}`).join("\n")}`).join("\n\n"));
  if (resume.selected_github_projects.length) sections.push("PROJECTS\n" + resume.selected_github_projects.map((item) => `${item.name} | ${item.technologies.join(", ")}\n${item.url}\n${item.bullets.map((bullet) => `- ${bullet}`).join("\n")}`).join("\n\n"));
  if (resume.education.length) sections.push("EDUCATION\n" + resume.education.map((item) => `${item.degree} | ${item.institution} | ${item.graduation_year}${item.cgpa === undefined ? "" : ` | CGPA ${item.cgpa}`}`).join("\n"));
  if (resume.certifications.length) sections.push("CERTIFICATIONS\n" + resume.certifications.map((item) => `${item.name} | ${item.issuer} | ${item.issued_at}`).join("\n"));
  return sections.join("\n\n") + "\n";
}

function browserRecognition() {
  return typeof window === "undefined" ? undefined : getSpeechRecognitionConstructor(window as Parameters<typeof getSpeechRecognitionConstructor>[0]);
}
const subscribeSpeechSupport = () => () => undefined;
const hasBrowserSpeech = () => Boolean(browserRecognition());
const noServerSpeech = () => false;

function ResumePreview({ resume, actorName, mode, onDownload, reused = false, downloading = false }: { resume: TailoredCv; actorName: string; mode: DashboardMode; onDownload(): void; reused?: boolean; downloading?: boolean }) {
  return (
    <details className="assistant-resume" open={reused || undefined}>
      <summary><span className="assistant-resume-toggle"><FileText size={16} aria-hidden="true" /> View tailored CV</span></summary>
      <div className="assistant-resume-content">
        <div className="assistant-resume-heading"><div><h4>{actorName}</h4><p>{resume.target_role}</p></div><button type="button" className="assistant-download" onClick={onDownload} disabled={downloading || mode === "demo"} title={mode === "demo" ? "PDF download needs a signed-in student account" : undefined}><Download size={15} aria-hidden="true" /> {downloading ? "Preparing PDF…" : "Download PDF"}</button></div>
        {mode === "demo" && <p className="assistant-resume-note">Sample CV from fictional profile evidence.</p>}
        <div className="assistant-resume-section"><h5>Summary</h5><p>{resume.summary}</p></div>
        <div className="assistant-resume-section"><h5>Skills</h5>{Object.entries(resume.skills_categorized).filter(([, values]) => values.length > 0).map(([category, values]) => <p key={category}><strong>{category.replaceAll("_", " ")}: </strong>{values.join(", ")}</p>)}</div>
        {resume.experience.length > 0 && <div className="assistant-resume-section"><h5>Experience</h5>{resume.experience.map((item, index) => <div key={index}><h6>{item.title} · {item.company}</h6><p>{item.start_date} – {item.end_date ?? "Present"}</p><ul>{item.bullets.map((bullet, bulletIndex) => <li key={bulletIndex}>{bullet}</li>)}</ul></div>)}</div>}
        {resume.selected_github_projects.length > 0 && <div className="assistant-resume-section"><h5>Projects</h5>{resume.selected_github_projects.map((item, index) => <div key={index}><h6>{item.name}</h6><p>{item.technologies.join(", ")}</p><ul>{item.bullets.map((bullet, bulletIndex) => <li key={bulletIndex}>{bullet}</li>)}</ul></div>)}</div>}
        {resume.education.length > 0 && <div className="assistant-resume-section"><h5>Education</h5>{resume.education.map((item, index) => <p key={index}><strong>{item.degree}</strong> · {item.institution} · {item.graduation_year}{item.cgpa === undefined ? "" : ` · CGPA ${item.cgpa}`}</p>)}</div>}
        {resume.certifications.length > 0 && <div className="assistant-resume-section"><h5>Certifications</h5>{resume.certifications.map((item, index) => <p key={index}>{item.name} · {item.issuer} · {item.issued_at}</p>)}</div>}
      </div>
    </details>
  );
}

// A role change remounts the inner bar, cancelling the old workspace's request
// and preventing its draft or private answer from appearing in the next role.
export const CommandBar = forwardRef<CommandBarHandle, CommandBarProps>(function CommandBar(props, ref) {
  return <CommandBarInner key={`${props.role}:${props.mode}`} {...props} ref={ref} />;
});

const CommandBarInner = forwardRef<CommandBarHandle, CommandBarProps>(function CommandBarInner({ role, mode, actorName, prompts, onResult }, ref) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [voiceState, setVoiceState] = useState<SpeechState>("idle");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [result, setResult] = useState<DashboardCommandResult | null>(null);
  const [resumeSessions, setResumeSessions] = useState<Array<{ key: string; jobId: string; answer: DashboardCommandResult & { resume: TailoredCv } }>>([]);
  const [lastCommand, setLastCommand] = useState<{ text: string; jobId?: string; forceNewCv: boolean } | null>(null);
  // Recent requests let the assistant resolve follow-ups ("only the hybrid ones").
  // Cleared by "New topic" and, via remount, by a role change.
  const [conversation, setConversation] = useState<string[]>([]);
  const conversationRef = useRef<string[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  const draftRef = useRef("");
  const mounted = useRef(true);
  const request = useRef<AbortController | null>(null);
  const speech = useRef<SpeechController | null>(null);
  const downloads = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const speechSupported = useSyncExternalStore(subscribeSpeechSupport, hasBrowserSpeech, noServerSpeech);
  const speaking = voiceState !== "idle";

  const updateDraft = useCallback((value: string) => { draftRef.current = value; setDraft(value); }, []);

  useEffect(() => {
    mounted.current = true;
    const downloadTimers = downloads.current;
    function focusShortcut(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") { event.preventDefault(); input.current?.focus(); }
    }
    document.addEventListener("keydown", focusShortcut);
    return () => {
      mounted.current = false;
      document.removeEventListener("keydown", focusShortcut);
      request.current?.abort();
      speech.current?.dispose();
      speech.current = null;
      for (const [url, timer] of downloadTimers) { clearTimeout(timer); URL.revokeObjectURL(url); }
      downloadTimers.clear();
    };
  }, []);

  const submit = useCallback(async (value: string, jobId?: string, forceNewCv = false) => {
    if (request.current) return;
    const text = value.trim();
    if (!text) { input.current?.focus(); return; }
    if (text.length > maxCommandLength) { setRequestError("Keep your request under 2,000 characters, then send it again."); return; }
    speech.current?.abort();
    setVoiceError(null);
    updateDraft(text);
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setCancelled(false);
    setRequestError(null);
    setResult(null);
    setStatus("Sending your request…");
    setLastCommand({ text, jobId, forceNewCv });
    try {
      const response = await fetch("/api/dashboard/command", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ role, text, ...(jobId ? { jobId } : {}), ...(forceNewCv ? { forceNewCv: true } : {}), ...(conversationRef.current.length ? { history: conversationRef.current } : {}) }),
      });
      const answer = await readDashboardCommandStream(response, (event) => {
        if (mounted.current && request.current === controller && event.type === "status") setStatus(event.message);
      }, { signal: controller.signal });
      if (!mounted.current || request.current !== controller || controller.signal.aborted) return;
      setResult(answer);
      const remembered = [...conversationRef.current, answer.followUp?.interpretedAs ?? text].slice(-4);
      conversationRef.current = remembered;
      setConversation(remembered);
      if (answer.mode === "live" && role === "student" && jobId && answer.resume) {
        const resume = answer.resume;
        const key = jobId + JSON.stringify(resume);
        setResumeSessions((sessions) => sessions.some((session) => session.key === key)
          ? sessions.map((session) => session.key === key ? { ...session, answer: { ...session.answer, cvDraft: answer.cvDraft } } : session)
          : [...sessions, { key, jobId, answer: { ...answer, resume } }]);
      }
      setStatus(`${answer.title} is ready. Review the answer below.`);
      if (draftRef.current === text) updateDraft("");
      onResult?.(answer);
    } catch (error) {
      if (!mounted.current || request.current !== controller) return;
      if (controller.signal.aborted) {
        setCancelled(true);
        setStatus("Request stopped. Your draft is ready to edit or retry.");
      } else {
        setRequestError(error instanceof DashboardStreamError ? error.message : "The assistant connection failed. Check your connection and retry.");
        setStatus("");
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (mounted.current) setPending(false);
      }
    }
  }, [onResult, role, updateDraft]);

  useImperativeHandle(ref, () => ({ focus() { input.current?.focus(); }, submit(text, jobId) { void submit(text, jobId); } }), [submit]);

  function newTopic() {
    conversationRef.current = [];
    setConversation([]);
    input.current?.focus();
  }
  function toggleVoice() {
    if (request.current) return;
    if (speaking) { speech.current?.stop(); return; }
    setVoiceError(null);
    if (!speech.current) speech.current = createSpeechController(browserRecognition(), { onDraft: updateDraft, onState: setVoiceState, onError: setVoiceError });
    speech.current.start(draftRef.current);
  }
  function submitDraft() {
    const text = draftRef.current.trim();
    void submit(text, text === lastCommand?.text ? lastCommand.jobId : undefined, text === lastCommand?.text && lastCommand.forceNewCv);
  }
  function send(event: FormEvent) { event.preventDefault(); submitDraft(); }
  function inputKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); submitDraft(); }
  }
  // The PDF uses the same layout and fonts as the resume editor; name and links come from the signed-in account.
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  async function downloadResume() {
    if (!result?.resume || result.mode !== "live" || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const response = await fetch("/api/workspace/cv-pdf", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ resume: result.resume }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error?.message ?? "The PDF could not be created. Try again.");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${actorName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "placement"}-cv.pdf`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      const timer = setTimeout(() => { URL.revokeObjectURL(url); downloads.current.delete(url); }, 1000);
      downloads.current.set(url, timer);
    } catch (failure) { setRequestError(failure instanceof Error ? failure.message : "The PDF could not be created. Try again."); }
    finally { setDownloadingPdf(false); }
  }

  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const resultId = `${id}-result`;
  const voiceStatus = voiceState === "starting" ? "Starting voice input…" : voiceState === "stopping" ? "Finishing voice input…" : "Listening. Review your draft, then send it when ready.";

  return (
    <section className="command-bar" aria-label="Placement assistant">
      <div className="command-heading">
        <div className="command-identity">
          <label htmlFor={`${id}-input`}><MessageSquareText size={19} aria-hidden="true" />What’s your next move?</label>
        </div>
        <div className="command-meta"><span className="command-mode">{mode === "demo" ? "Sample answers" : "Your workspace"}</span><kbd className="command-shortcut">Ctrl / Cmd K</kbd></div>
      </div>
      {mode === "live" && role !== "student" && <p className="form-help">Try “Close the Graduate Engineer drive for Acme” or “Mark Acme relationship contacted; note: We spoke on Monday.” Campus changes are reviewed before saving.</p>}
      <form className="command-form" onSubmit={send} aria-busy={pending}>
        <div className="command-input-row">
          <textarea ref={input} id={`${id}-input`} className="command-input" rows={1} maxLength={maxCommandLength} value={draft} placeholder={prompts[0] ?? "Ask about applications, opportunities, or your next step…"} aria-describedby={`${helpId}${voiceError || requestError ? ` ${errorId}` : ""}`} onChange={(event) => { speech.current?.abort(); updateDraft(event.target.value); setRequestError(null); setVoiceError(null); setCancelled(false); }} onKeyDown={inputKey} />
          <div className="command-actions">
            {mode === "demo" || speaking ? <button type="button" className="command-mic" onClick={toggleVoice} disabled={!speechSupported || pending || voiceState === "stopping"} aria-label={!speechSupported ? "Voice input unavailable in this browser" : speaking ? "Stop voice input" : "Start voice input"} aria-pressed={speaking} title={!speechSupported ? "Type your request; this browser does not support voice input" : speaking ? "Stop voice input" : "Start voice input"}>{speaking ? <Square size={15} aria-hidden="true" /> : <Mic size={17} aria-hidden="true" />}<span className="command-button-label">{speaking ? "Stop" : "Voice"}</span></button>
              : <CloudVoiceInput disabled={pending} onTypeInstead={() => input.current?.focus()} onBrowserVoice={speechSupported ? toggleVoice : undefined} onTranscript={(text) => {
                const next = [draftRef.current.trimEnd(), text].filter(Boolean).join(" ");
                if (next.length > maxCommandLength) throw Error("This transcript would exceed the 2,000-character command limit. Shorten your draft or record a shorter request.");
                setVoiceError(null); updateDraft(next); queueMicrotask(() => input.current?.focus());
              }} />}
            <button type="submit" className="command-send" disabled={pending || !draft.trim() || draft.length > maxCommandLength} aria-label={pending ? "Sending request" : "Send request"}><span className="command-button-label">{pending ? "Sending" : "Send"}</span>{pending ? <LoaderCircle size={17} className="command-spinner" aria-hidden="true" /> : <ArrowUpRight size={17} aria-hidden="true" />}</button>
          </div>
        </div>
        <div className="command-footer">
          <div className="command-prompts" aria-label="Suggested requests">{prompts.map((prompt) => <button key={prompt} type="button" className="command-prompt" onClick={() => { void submit(prompt); }} disabled={pending}><span>{prompt}</span><ArrowUpRight size={13} className="command-prompt-icon" aria-hidden="true" /></button>)}</div>
          <div className="command-help"><p id={helpId} className="command-hint">{conversation.length ? "Follow-ups like “only hybrid” use your recent requests · " : ""}{mode === "live" || speechSupported ? "Enter to send · Voice stays a draft." : "Enter to send · Voice unavailable."}<span className="sr-only"> Shift+Enter for a new line. Review your draft before sending.</span></p>{conversation.length > 0 && <button type="button" className="command-new-topic text-action" disabled={pending} onClick={newTopic}><MessageSquarePlus size={14} aria-hidden="true" />New topic</button>}{draft.length > 1700 && <span className="command-character-count">{draft.length.toLocaleString()} / 2,000</span>}</div>
        </div>
      </form>
      <div className="command-status" role="status" aria-live="polite" aria-atomic="true">{speaking ? <span className="command-status-content"><AudioLines size={16} aria-hidden="true" /><span>{voiceStatus}</span></span> : status ? <><span className="command-status-content">{pending ? <LoaderCircle size={16} className="command-spinner" aria-hidden="true" /> : result ? <Check size={16} aria-hidden="true" /> : cancelled ? <Square size={14} aria-hidden="true" /> : null}<span>{status}</span></span>{pending && <button type="button" className="command-cancel" onClick={() => { request.current?.abort(); }}><Square size={13} aria-hidden="true" /> Stop request</button>}</> : null}</div>
      {(voiceError || requestError) && <div id={errorId} className="command-error" role="alert"><div className="command-error-message"><CircleAlert size={17} aria-hidden="true" /><p>{voiceError ?? requestError}</p></div>{requestError && lastCommand && <button type="button" className="command-retry" disabled={pending} onClick={() => { void submit(lastCommand.text, lastCommand.jobId, lastCommand.forceNewCv); }}><RotateCcw size={14} aria-hidden="true" /> Retry request</button>}</div>}
      {cancelled && lastCommand && <button type="button" className="command-retry" disabled={pending} onClick={() => { void submit(lastCommand.text, lastCommand.jobId, lastCommand.forceNewCv); }}><RotateCcw size={14} aria-hidden="true" /> Retry request</button>}
      {result && <section className="assistant-result" aria-labelledby={resultId}>
        <div className="assistant-heading"><div className="assistant-heading-main"><h3 id={resultId}>{result.title}</h3><span className="assistant-complete-icon assistant-ready"><Check size={15} aria-hidden="true" /> Ready</span>{result.mode === "demo" && <span className="assistant-sample">Sample answer · fictional records</span>}</div><button type="button" className="assistant-dismiss" aria-label="Dismiss assistant answer" onClick={() => { setResult(null); setStatus(""); }}><X size={17} aria-hidden="true" /></button></div>
        {result.followUp && <p className="assistant-follow-up"><CornerDownRight size={14} aria-hidden="true" />Understood as “{result.followUp.interpretedAs}”</p>}
        <p className="assistant-message">{result.message}</p>
        {result.proposal && <CampusProposalReview key={result.proposal.token} proposal={result.proposal} onApplied={() => {
          window.dispatchEvent(new Event("placement:campus-changed"));
          setResult({ ...result, title: "Campus change saved", message: "The reviewed change was saved. No message was sent.", proposal: undefined });
          setStatus("The reviewed campus change was saved.");
          onResult?.(result);
        }} onDismiss={() => { setResult(null); setStatus("The proposed change was discarded."); }} />}
        {result.items.length > 0 && <ul className="assistant-items">{result.items.map((item, index) => {
          const href = getSafeResultHref(item.href, result.mode);
          return <li key={`${item.id}-${index}`} className="assistant-item">
            <div className="assistant-item-content">
              <div className="assistant-item-heading"><p className="assistant-item-title">{item.title}</p>{item.badge && <span className="assistant-badge">{item.badge}</span>}</div>
              {item.subtitle && <p className="assistant-item-subtitle">{item.subtitle}</p>}
              {item.detail && <p className="assistant-item-detail">{item.detail}</p>}
              <ResultSources sources={item.sources} mode={result.mode} />
              {(result.kind === "opportunities" || item.recordKind === "job") && result.mode === "live" && role === "student" && <div className="assistant-job-actions"><SaveJobButton jobId={item.id} /><button className="text-action" type="button" disabled={pending} onClick={() => { void submit("Tailor my CV for " + item.title, item.id); }}>Tailor my CV<ArrowUpRight aria-hidden="true" /></button></div>}
            </div>
            {href && <a className="assistant-link" href={href} target={href.startsWith("mailto:") ? undefined : "_blank"} rel="noopener noreferrer">{href.startsWith("mailto:") ? "Email contact" : result.kind === "contacts" || item.recordKind === "contact" || item.recordKind === "alumni" ? "View profile" : "Open link"}<ArrowUpRight size={14} aria-hidden="true" /></a>}
          </li>;
        })}</ul>}
        {result.resume && <ResumePreview resume={result.resume} actorName={actorName} mode={result.mode} onDownload={() => { void downloadResume(); }} reused={result.cvDraft?.reused} downloading={downloadingPdf} />}
      </section>}
      {resumeSessions.length > 0 && <div className="assistant-resume-sessions">{resumeSessions.map((session) => <details open key={session.key} className="assistant-resume-session"><summary><FileText aria-hidden="true" />Resume draft · {session.answer.resume.target_role}</summary><p className="form-help">This editor stays open while you ask other questions. Save a version before leaving this page.</p><CvDraftActions draft={session.answer.cvDraft} pending={pending} onGenerate={() => { void submit("Tailor my CV for " + session.answer.resume.target_role, session.jobId, true); }} /><ResumeLauncher jobId={session.jobId} resume={session.answer.resume} onSaved={() => onResult?.(session.answer)} /></details>)}</div>}
    </section>
  );
});
