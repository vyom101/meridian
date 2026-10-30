"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Check, Copy, Link2, Monitor, RefreshCw, Unplug } from "lucide-react";
import type { CaptureDevice } from "@/lib/browser-capture/schemas";
import styles from "./browser-capture-panel.module.css";

async function request<T>(path: string, body: unknown = {}, method = "POST", signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/browser-capture/${path}`, { method, credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error?.message ?? "Browser connections could not be updated.");
  return payload as T;
}

export function BrowserCapturePanel() {
  const [devices, setDevices] = useState<CaptureDevice[]>([]);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    request<{ devices: CaptureDevice[] }>("devices", {}, "POST", controller.signal).then((value) => setDevices(value.devices)).catch((failure) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Browser connections could not be loaded.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!pairing) return;
    const timer = setTimeout(() => { setPairing(null); setMessage("Pairing code expired. Create a new code when you are ready."); }, Math.max(0, Date.parse(pairing.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [pairing]);
  async function refresh() {
    setError(""); setPending(true);
    try { setDevices((await request<{ devices: CaptureDevice[] }>("devices")).devices); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Browser connections could not be loaded."); }
    finally { setPending(false); }
  }
  async function pair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(""); setMessage(""); setPending(true); setPairing(null);
    try {
      setPairing(await request("pairings", { extensionId: String(form.get("extensionId") ?? "").trim(), label: String(form.get("label") ?? "").trim() }));
      setMessage("Paste this code into the extension. It connects only to your student account.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The pairing code could not be created."); }
    finally { setPending(false); }
  }
  async function revoke(id: string) {
    setError(""); setMessage(""); setPending(true);
    try {
      const result = await request<{ device: CaptureDevice }>(`devices/${id}`, {}, "DELETE");
      setDevices((previous) => previous.map((device) => device.id === id ? result.device : device));
      setMessage("Browser access revoked. Its token can no longer record applications.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "This connection could not be revoked."); }
    finally { setPending(false); }
  }
  async function copy() {
    if (!pairing) return;
    try { await navigator.clipboard.writeText(pairing.code); setMessage("Pairing code copied. Paste it into the extension within five minutes."); }
    catch { setError("Copy the code from the field below."); }
  }
  return <section id="browser-connections" className={`workspace-panel ${styles.panel}`} aria-labelledby="browser-capture-heading">
    <div className="section-heading"><div><h2 id="browser-capture-heading">Browser connections</h2><p>Bring applications you already submitted into your tracker.</p></div><Monitor aria-hidden="true" /></div>
    <p className={styles.intro}>The Next Move extension reads a job page when you open it and asks you to review the employer, role and submission confirmation. Each application is recorded only after your confirmation.</p>
    <details className={styles.setup}><summary><Link2 aria-hidden="true" />Connect Chrome or Edge</summary>
      <p>Load the supplied <strong>extension</strong> folder as an unpacked extension in your browser. Open its popup and copy the extension ID. Create a code here, then paste it into that popup.</p>
      <form onSubmit={pair} aria-busy={pending}><fieldset className="form-grid" disabled={pending}><legend className="sr-only">Create a browser pairing code</legend>
        <label>Browser name<input name="label" required maxLength={80} placeholder="My laptop · Chrome" autoComplete="off" /></label>
        <label>Extension ID<input name="extensionId" required pattern="[a-p]{32}" minLength={32} maxLength={32} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="Copy from the extension popup" /></label>
      </fieldset><button className="primary-button" type="submit" disabled={pending}>Create a pairing code<Link2 aria-hidden="true" /></button></form>
      {pairing && <div className={styles.pairing}><label>One-time code · expires {new Date(pairing.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}<input value={pairing.code} readOnly autoComplete="off" spellCheck={false} aria-label="One-time browser pairing code" onFocus={(event) => event.currentTarget.select()} /></label><button type="button" className="subtle-button" onClick={copy}><Copy aria-hidden="true" />Copy code</button><p>Keep this code private. A new code replaces your previous pending code.</p></div>}
    </details>
    <div className={styles.connections}><div className={styles.listHeading}><h3>Your browsers</h3><button type="button" className="text-action" onClick={refresh} disabled={pending || loading}><RefreshCw aria-hidden="true" />Refresh</button></div>
      {loading ? <p className="quiet-note" role="status">Loading your browser connections…</p> : devices.length === 0 ? <p className="quiet-note">No browsers paired yet. Your existing applications are ready to use.</p> : <ul className={styles.list}>{devices.map((device) => <li key={device.id}><div><strong>{device.label}</strong><p>{device.revokedAt ? "Access revoked" : `Expires ${new Date(device.expiresAt).toLocaleDateString()}`}{device.lastUsedAt ? ` · Last capture ${new Date(device.lastUsedAt).toLocaleDateString()}` : ""}</p><span className={styles.origin}>{device.extensionOrigin}</span></div>{device.revokedAt ? <span className={styles.revoked}><Check aria-hidden="true" />Revoked</span> : <button type="button" className="subtle-button" disabled={pending} onClick={() => revoke(device.id)}><Unplug aria-hidden="true" />Revoke</button>}</li>)}</ul>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status">{message}</p>}
    <p className={styles.privacy}>The extension saves the reviewed job details. It does not read application answers, resumes, passwords or browsing history. Revoke a browser here at any time.</p>
  </section>;
}
