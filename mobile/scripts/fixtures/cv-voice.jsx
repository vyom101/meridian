import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { CommandBar } from "../../../src/components/dashboard/command-bar";
import { ResumeEditor } from "../../../src/components/workspace/resume-editor";
import { validModelResume } from "../../../tests/fixtures/resume";
import "../../../src/app/globals.css";
import "@fontsource-variable/manrope";
import "@fontsource/anton";

window.__checks = { pdfRequests: [], shares: [], voiceUploads: 0, commandRequests: 0, tracksStopped: 0 };
window.__shareMode = "success";
window.__pdfMode = "success";
window.__microphoneMode = "allow";
Object.defineProperty(navigator, "canShare", { configurable: true, value: ({ files }) => window.__shareMode !== "unsupported" && files?.[0]?.type === "application/pdf" });
Object.defineProperty(navigator, "share", { configurable: true, value: async ({ files }) => {
  window.__checks.shares.push({ name: files[0].name, text: await files[0].text() });
  if (window.__shareMode === "cancel") throw new DOMException("Cancelled", "AbortError");
} });
Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => {
  if (window.__microphoneMode === "denied") throw new DOMException("Denied", "NotAllowedError");
  const stream = { getTracks: () => [{ stop: () => window.__checks.tracksStopped++ }] };
  if (window.__microphoneMode === "pending") return new Promise((resolve) => { window.__allowMicrophone = () => resolve(stream); });
  return stream;
} } });
window.MediaRecorder = class {
  static isTypeSupported(type) { return type.startsWith("audio/webm"); }
  mimeType = "audio/webm;codecs=opus";
  start() {}
  stop() { this.ondataavailable?.({ data: new Blob(["synthetic audio"], { type: "audio/webm" }) }); this.onstop?.(); }
};
const fetchOriginal = window.fetch.bind(window);
window.fetch = (input, options) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.origin);
  if (url.origin !== location.origin) throw Error("External calls are forbidden in this synthetic fixture.");
  if (url.pathname === "/api/dashboard/voice") {
    window.__checks.voiceUploads++;
    return new Promise((resolve, reject) => {
      window.__finishTranscription = () => resolve(Response.json({ text: "Find entry-level jobs" }));
      options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    });
  }
  if (url.pathname.includes("/resume/versions/")) {
    window.__checks.pdfRequests.push(url.pathname);
    if (window.__pdfMode === "html") return Promise.resolve(new Response("<html>Sign in again</html>", { headers: { "content-type": "text/html" } }));
    if (window.__pdfMode === "error") return Promise.resolve(Response.json({ error: { message: "Sample PDF is temporarily unavailable. Retry to continue." } }, { status: 503 }));
    if (window.__pdfMode === "pending") return new Promise((resolve, reject) => {
      window.__releasePdf = () => fetchOriginal(input, options).then(resolve, reject);
      options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    });
    return fetchOriginal(input, options);
  }
  if (url.pathname.startsWith("/api/")) { window.__checks.commandRequests++; return Promise.reject(Error("No commands or writes are permitted in this fixture.")); }
  return fetchOriginal(input, options);
};
const resume = validModelResume();
const versions = [1, 2].map((version) => ({ id: `fixture-version-${version}`, version, resume, identity: { fullName: "Example Student", email: "student@example.test", githubUrl: null, linkedinUrl: null }, review: { resume, canSave: true, issues: [], coverage: { percent: 40, matchedKeywords: ["React"], missingKeywords: [], totalKeywords: 10 } }, createdAt: "2026-11-02T09:00:00.000Z" }));
function Fixture() {
  const [showEditor, setShowEditor] = useState(false);
  return <main className="fixture dashboard-app">
    <p className="fixture-label">Synthetic CV and voice preview · no real account or provider calls</p>
    <CommandBar role="student" mode="live" actorName="Example Student" prompts={["Find entry-level jobs"]} />
    <button type="button" className="subtle-button fixture-toggle" onClick={() => setShowEditor((open) => !open)}>{showEditor ? "Close sample resume" : "Open sample resume"}</button>
    {showEditor && <ResumeEditor applicationId="fixture-application" initialResume={resume} initialVersions={versions} applicationStage="applied" />}
  </main>;
}
createRoot(document.querySelector("#root")).render(<Fixture />);
