"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, Copy, RefreshCw } from "lucide-react";
import styles from "./invitation-manager.module.css";

type Invitation = { id: string; email: string; role: "tpo" | "company"; collegeName: string; companyName: string | null; status: "pending" | "accepted" | "expired"; expiresAt: string; createdAt: string };
type Company = { id: string; name: string; domain: string | null };
const roleLabel = { tpo: "Placement officer", company: "Company representative" } as const;
const statusLabel = { pending: "Waiting", accepted: "Accepted", expired: "Expired or cancelled" } as const;

async function readJson(response: Response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error?.message ?? "Something went wrong. Try again.");
  return data;
}
const when = (value: string) => new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function InvitationManager({ defaultCollege }: { defaultCollege: string }) {
  const [invitations, setInvitations] = useState<Invitation[] | null>(null);
  const [listError, setListError] = useState("");
  const [role, setRole] = useState<"tpo" | "company">("tpo");
  const [companyQuery, setCompanyQuery] = useState("");
  const [found, setFound] = useState<{ query: string; companies: Company[] }>({ query: "", companies: [] });
  const [company, setCompany] = useState<Company | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ email: string; link: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try { const data = await readJson(await fetch("/api/admin/invitations", { cache: "no-store" })); setInvitations(data.invitations); setListError(""); }
    catch (failure) { setListError(failure instanceof Error ? failure.message : "Invitations could not be loaded."); }
  }, []);
  useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => clearTimeout(timer); }, [load]);

  // Company search: results are kept with the text they answer, so stale ones are never shown.
  const search = companyQuery.trim();
  const searching = role === "company" && search.length >= 2 && !company;
  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try { setFound({ query: search, companies: (await readJson(await fetch(`/api/admin/invitations?company=${encodeURIComponent(search)}`, { signal: controller.signal }))).companies }); }
      catch { if (!controller.signal.aborted) setFound({ query: search, companies: [] }); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [searching, search]);
  const companies = searching && found.query === search ? found.companies : [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    setError(""); setCreated(null); setCopied(false);
    if (role === "company" && !company) { setError("Choose the company this person will represent."); return; }
    setPending(true);
    try {
      const email = String(form.get("email") ?? "").trim();
      const result = await readJson(await fetch("/api/admin/invitations", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, role, collegeName: String(form.get("college") ?? ""), expiresInHours: Number(form.get("hours")), ...(role === "company" && company ? { companyId: company.id } : {}) }),
      }));
      setCreated({ email, link: result.link, expiresAt: result.expiresAt });
      element.reset(); setRole("tpo"); setCompany(null); setCompanyQuery("");
      void load();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The invitation could not be created."); }
    finally { setPending(false); }
  }

  async function cancel(id: string) {
    setListError("");
    try { await readJson(await fetch(`/api/admin/invitations?id=${encodeURIComponent(id)}`, { method: "DELETE" })); void load(); }
    catch (failure) { setListError(failure instanceof Error ? failure.message : "The invitation could not be cancelled."); }
  }

  async function copy() {
    if (!created) return;
    try { await navigator.clipboard.writeText(created.link); setCopied(true); } catch { setCopied(false); }
  }

  return <div className={styles.page}>
    <div className={styles.intro}><h1>INVITE<br />PEOPLE.</h1><p>Placement officers and company representatives join by invitation. Create a link here and send it to them yourself; the app doesn&apos;t email it. Each link works once, only for the Google account with that exact email.</p></div>

    <section className={styles.panel} aria-labelledby="new-invitation">
      <h2 id="new-invitation">New invitation</h2>
      <form onSubmit={submit} aria-busy={pending}>
        <fieldset className="form-grid" disabled={pending}><legend className="sr-only">Invitation details</legend>
          <label>Their Google email<input name="email" type="email" required maxLength={320} autoComplete="off" placeholder="officer@college.edu" /></label>
          <label>Role<select value={role} onChange={(event) => setRole(event.target.value as "tpo" | "company")}><option value="tpo">Placement officer (TPO)</option><option value="company">Company representative</option></select></label>
          <label>College<span>Must match the college name students have on their profiles.</span><input name="college" required maxLength={180} defaultValue={defaultCollege} /></label>
          <label>Link works for<select name="hours" defaultValue="72"><option value="24">1 day</option><option value="72">3 days</option><option value="168">7 days</option></select></label>
          {role === "company" && <div className={`form-wide ${styles.companyPicker}`}>
            <label>Company<span>Search companies already in Placement by name or website.</span><input value={companyQuery} onChange={(event) => { setCompanyQuery(event.target.value); setCompany(null); }} placeholder="Start typing a company name" autoComplete="off" /></label>
            {company && <p className="form-success">Representing {company.name}{company.domain ? ` (${company.domain})` : ""}</p>}
            {!company && companies.length > 0 && <ul className={styles.companyList} aria-label="Matching companies">{companies.map((item) => <li key={item.id}><button type="button" onClick={() => { setCompany(item); setCompanyQuery(item.name); }}>{item.name}{item.domain && <span>{item.domain}</span>}</button></li>)}</ul>}
          </div>}
        </fieldset>
        <p className="form-help">Inviting someone who already has a student account changes that account to the new role. To try the placement team side yourself, invite a different Google account of yours.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-button" type="submit" disabled={pending}>{pending ? "Creating…" : "Create invitation link"}</button>
      </form>
      {created && <div className={styles.created} role="status">
        <p><strong>Invitation for {created.email}</strong> · works until {when(created.expiresAt)}. Copy it now: for safety the link isn&apos;t shown again.</p>
        <div className={styles.linkRow}><input readOnly value={created.link} aria-label="Invitation link" onFocus={(event) => event.currentTarget.select()} /><button type="button" className="subtle-button" onClick={copy}>{copied ? <><Check aria-hidden="true" />Copied</> : <><Copy aria-hidden="true" />Copy link</>}</button></div>
      </div>}
    </section>

    <section className={styles.panel} aria-labelledby="recent-invitations">
      <div className={styles.listHeading}><h2 id="recent-invitations">Recent invitations</h2><button type="button" className="text-action" onClick={() => void load()}><RefreshCw aria-hidden="true" />Refresh</button></div>
      {listError && <p className="form-error" role="alert">{listError}</p>}
      {invitations === null && !listError && <p className="form-help" role="status">Loading invitations…</p>}
      {invitations?.length === 0 && <p className="form-help">No invitations yet.</p>}
      {!!invitations?.length && <ul className={styles.list}>{invitations.map((row) => <li key={row.id}>
        <div><strong>{row.email}</strong><span>{roleLabel[row.role]} · {row.collegeName}{row.companyName ? ` · ${row.companyName}` : ""}</span><span>Created {when(row.createdAt)}{row.status === "pending" ? ` · works until ${when(row.expiresAt)}` : ""}</span></div>
        <div className={styles.rowActions}><span className={styles.status} data-status={row.status}>{statusLabel[row.status]}</span>{row.status === "pending" && <button type="button" className="text-action" onClick={() => void cancel(row.id)}>Cancel</button>}</div>
      </li>)}</ul>}
    </section>
  </div>;
}
