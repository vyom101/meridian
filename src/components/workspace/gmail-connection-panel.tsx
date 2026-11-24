"use client";

import { GmailInboxActivity } from "./gmail-inbox-activity";
import { GmailStatusNotice } from "./gmail-status-notice";
import { InboxApplicationFinder } from "./inbox-application-finder";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Inbox, RefreshCw, ShieldCheck, Sparkles, Unplug } from "lucide-react";
import type { GmailConnectionStatus } from "@/lib/gmail/connection";
import { describeGmailTracking, describeGmailCheckResult, isGmailProgress, isGmailReconnectRequired } from "@/lib/gmail/readiness";
import styles from "./gmail-connection-panel.module.css";
import type { GmailReviewSummary } from "@/lib/gmail/review-contracts";
import type { GmailResolution,GmailResolutionApplication } from "@/lib/gmail/resolution-contracts";

const endpoint = "/api/integrations/gmail";
class GmailRequestError extends Error {
  constructor(message:string,readonly code?:string){super(message);}
}
async function request(method = "GET", path = "", signal?: AbortSignal): Promise<GmailConnectionStatus> {
  const response = await fetch(endpoint + path, { method, credentials: "same-origin", cache: "no-store", signal });
  const value = await response.json();
  if (!response.ok) throw new GmailRequestError(value.error?.message ?? "Your inbox connection could not be loaded.",value.error?.code);
  return value;
}
const consentMessages: Record<string, string> = {
  connected: "Gmail connected. New inbox messages can now update matching applications.",
  account_changed: "Connect the same Google account you use to sign in to Next Move.",
  expired: "The connection request expired or was cancelled. Start again when you are ready.",
  consent_required: "Google did not grant the required read-only access. Start again and allow Gmail access.",
  resync_required: "Your earlier Gmail history expired. Disconnect, then reconnect to start checking from now.",
  api_disabled: "Enable Gmail API in the Google Cloud project that owns this app's OAuth client, then connect Gmail again.",
  access_expired: "Google access expired or was revoked. Connect Gmail again to grant fresh read-only access.",
  rate_limited: "Google's Gmail request limit was reached. Wait before trying again.",
  oauth_unavailable: "Google could not exchange the authorization code. Start Connect Gmail again; check the OAuth client and exact callback if it persists.",
  unavailable: "Gmail could not be connected. Check that Gmail API access and your Google test-user account are enabled, then retry.",
};
const dateLabel = (value: string) => new Date(value).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function GmailConnectionPanel({applications=[]}:{applications?:GmailResolutionApplication[]}={}) {
  const router = useRouter();
  const [status, setStatus] = useState<GmailConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true), [pending, setPending] = useState(false), [consent, setConsent] = useState(false);
  // Keeps the inbox finder (and its result) on screen after its last flagged email is resolved.
  const [finderUsed, setFinderUsed] = useState(false);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const [reviewSummary,setReviewSummary]=useState<GmailReviewSummary|null>(null);
  const [reviewing,setReviewing]=useState(false);
  // A review asked for during the post-check waiting interval starts by itself
  // once the interval ends, instead of failing and asking the student to retry.
  const [queuedReview,setQueuedReview]=useState<string[]|null>(null);
  const busy = useRef(false);
  const latestEvents = useRef("");
  const reconnectRequired=isGmailReconnectRequired(status?.lastErrorCode);
  const showFailure=useCallback((failure:unknown,fallback:string)=>{
    if(failure instanceof GmailRequestError&&isGmailReconnectRequired(failure.code)){
      setStatus((current)=>current?{...current,lastErrorCode:failure.code}:current);
      setError("");setMessage("");
    }else setError(failure instanceof Error?failure.message:fallback);
  },[]);

  useEffect(() => {
    const controller = new AbortController();
    request("GET", "", controller.signal).then((value) => {
      if (controller.signal.aborted) return;
      setStatus(value); latestEvents.current = JSON.stringify(value.recentEvents);
      const result = new URL(window.location.href).searchParams.get("gmail");
      if (result && consentMessages[result]) (result === "connected" ? setMessage : setError)(consentMessages[result]);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Your inbox connection could not be loaded.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!status?.connected || status.resyncRequired || reconnectRequired) return;
    const controller = new AbortController();
    let stopped = false;
    const poll = async () => {
      if (document.visibilityState !== "visible" || busy.current || stopped || queuedReview) return;
      busy.current = true;
      try {
        const value = await request("POST", "/sync", controller.signal);
        if (stopped) return;
        setStatus(value);
        const next = JSON.stringify(value.recentEvents);
        if (next !== latestEvents.current) { latestEvents.current = next; router.refresh(); }
        setError("");
        setMessage("");
      } catch (failure) {
        if (!stopped) showFailure(failure,"Automatic inbox check failed. Retry shortly.");
      } finally { busy.current = false; }
    };
    const timer = window.setInterval(() => { void poll(); }, 60_000);
    return () => { stopped = true; controller.abort(); window.clearInterval(timer); };
  }, [status?.connected, status?.resyncRequired, reconnectRequired, router, showFailure, queuedReview]);

  async function sync() {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setMessage("");
    try {
      const value = await request("POST", "/sync");
      setStatus(value); latestEvents.current = JSON.stringify(value.recentEvents);
      setMessage(!value.throttled&&isGmailProgress(value.lastErrorCode)?"":describeGmailCheckResult(value));
      router.refresh();
    } catch (failure) { showFailure(failure,"Gmail could not be checked."); }
    finally { busy.current = false; setPending(false); }
  }
  async function disconnect() {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setMessage("");
    try { setStatus(await request("DELETE")); setConsent(false); setMessage("Gmail disconnected. Your saved application history remains available."); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Gmail could not be disconnected."); }
    finally { busy.current = false; setPending(false); }
  }
  async function review(messageIds:string[],attempt=0) {
    // An automatic inbox check may be running: wait for it rather than ignoring the click.
    if(busy.current){
      if(attempt<120){setReviewing(true);window.setTimeout(()=>{void review(messageIds,attempt+1);},500);}
      else {setReviewing(false);setError("An inbox check is still running. Try the review again in a moment.");}
      return;
    }
    busy.current=true;setPending(true);setReviewing(true);setError("");setMessage("");setReviewSummary(null);
    try {
      const response=await fetch(`${endpoint}/review`,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},body:JSON.stringify({messageIds,consent:true})});
      const value=await response.json();
      if(!response.ok&&value.error?.code==="GMAIL_REVIEW_WAIT"){setQueuedReview(messageIds);return;}
      // Another tab or device is checking the inbox: try again shortly instead of failing.
      if(!response.ok&&value.error?.code==="GMAIL_BUSY"&&attempt<6){window.setTimeout(()=>{void review(messageIds,attempt+1);},5_000);return;}
      if(!response.ok)throw new Error(value.error?.message??"AI review could not finish. The remaining emails are still available for review.");
      setReviewSummary(value);
    }catch(failure){setError(failure instanceof Error?failure.message:"AI review could not finish.");}
    finally {
      // Earlier messages may have committed before a later provider failure.
      // Refresh persisted activity in both cases; GET never triggers AI work.
      try{const value=await request();setStatus(value);latestEvents.current=JSON.stringify(value.recentEvents);router.refresh();}catch{/* Keep the original action result; the next normal refresh can recover status. */}
      busy.current=false;setPending(false);setReviewing(false);
    }
  }
  useEffect(()=>{
    if(!queuedReview)return;
    const timer=window.setTimeout(()=>{setQueuedReview(null);void review(queuedReview);},62_000);
    return ()=>window.clearTimeout(timer);
    // review is recreated each render; the queued IDs are the only trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[queuedReview]);
  async function resolve(input:GmailResolution) {
    if(busy.current){setError("An inbox check is running. Your choices are kept; wait briefly, then save the review again.");return;}
    busy.current=true;setPending(true);setError("");setMessage("");setReviewSummary(null);
    try {
      const response=await fetch(`${endpoint}/resolve`,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},body:JSON.stringify(input)});
      const value=await response.json();
      if(!response.ok)throw new Error(value.error?.message??"Your review could not be saved. Your choices are kept; try again.");
      setMessage(value.duplicate?"This email was already reviewed. Its saved outcome has been kept.":value.notification??"Your email review was saved.");
    }catch(failure){setError(failure instanceof Error?failure.message:"Your review could not be saved.");}
    finally {
      try{const value=await request();setStatus(value);latestEvents.current=JSON.stringify(value.recentEvents);router.refresh();}catch{/* Preserve the action outcome if the follow-up status fetch fails. */}
      busy.current=false;setPending(false);
    }
  }
  const flaggedIds=status?.recentEvents.filter((event)=>event.outcome==="needs_review").slice(0,3).map((event)=>event.messageId)??[];

  return <section id="inbox-connection" className={`workspace-panel ${styles.panel}`} aria-labelledby="gmail-connection-heading">
    <div className="section-heading"><div><h2 id="gmail-connection-heading">Your inbox, keeping up</h2><p>Let recruitment emails keep your application stages current.</p></div><Inbox aria-hidden="true" /></div>
    {loading ? <p className="quiet-note" role="status">Loading your Gmail connection…</p> : status?.connected ? <>
      <div className={`${styles.connected}${reconnectRequired?` ${styles.reconnect}`:""}`}>{reconnectRequired?<Unplug aria-hidden="true"/>:<ShieldCheck aria-hidden="true" />}<div><strong>{status.emailAddress}</strong><p>{describeGmailTracking(status)}{status.lastCheckedAt ? ` · Last completed check ${dateLabel(status.lastCheckedAt)}` : " · Waiting for the first completed check"}</p></div></div>
      {status.resyncRequired && <p className="form-error" role="alert">Gmail’s saved history expired. Disconnect and reconnect to check new mail from that point onward. Older unprocessed mail will need manual review.</p>}
      {!status.resyncRequired&&<GmailStatusNotice code={status.lastErrorCode} pending={pending}/>}
      <p className={styles.note}>Tracking starts when you connect. Save the real company and role in your applications so the agent can match an email confidently. Ambiguous messages are marked for review.</p>
      <div className={styles.actions}><button className="primary-button" type="button" onClick={sync} disabled={pending || status.resyncRequired || reconnectRequired}><RefreshCw aria-hidden="true" />{pending ? "Working…" : "Check new email"}</button><button className="subtle-button" type="button" disabled={pending} onClick={disconnect}><Unplug aria-hidden="true" />Disconnect Gmail</button></div>
    </> : <form action={`${endpoint}/connect`} method="post" className={styles.consent}>
      <p>With your permission, the agent reads new inbox messages and identifies application confirmations, assessments, interviews, offers and rejections.</p>
      <label className={styles.checkbox}><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} required /><span>I agree to read-only Gmail access and AI analysis of new email text for application tracking.</span></label>
      <button type="submit" className="primary-button" disabled={!consent || loading}>Connect Gmail<Inbox aria-hidden="true" /></button>
    </form>}
    <p className={styles.privacy}>New email text is processed by the configured AI provider. Attachments are excluded; full messages are not saved. Saved updates contain the stage, reason and Gmail reference. Disconnect here to stop tracking; manage Google’s permission separately in your Google account. <Link href="/privacy" className="underline">Privacy policy</Link></p>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className={status?.throttled||status?.syncPending||isGmailProgress(status?.lastErrorCode)?styles.progress:"form-success"} role="status">{message}</p>}
    {status?.connected&&(!!status.flaggedMessageIds?.length||finderUsed)&&<InboxApplicationFinder flaggedIds={status.flaggedMessageIds??[]} onAdded={()=>{setFinderUsed(true);void request().then((value)=>{setStatus(value);latestEvents.current=JSON.stringify(value.recentEvents);}).catch(()=>undefined);router.refresh();}}/>}
    {status?.connected&&flaggedIds.length>0&&<div className={styles.review}>
      <h3>Let AI take another look</h3>
      <p>The reviewer checks up to three flagged emails against your saved companies, roles and linked conversations. Clicking sends each selected email’s sender, subject and text plus those application details to the configured AI provider. Only supported stage changes are saved; full emails and attachments are not stored.</p>
      <button type="button" className="subtle-button" disabled={pending||!!queuedReview} onClick={()=>{void review(flaggedIds);}}><Sparkles aria-hidden="true"/>{reviewing?"AI is reviewing…":queuedReview?"Review starts in about a minute…":`Review ${flaggedIds.length} flagged ${flaggedIds.length===1?"email":"emails"}`}</button>
      {queuedReview?<p className={styles.progress} role="status">An inbox check just ran. The AI review will start automatically in about a minute; keep this page open.</p>:<p className="quiet-note">Save the company and role first if they are missing from your applications.</p>}
    </div>}
    {reviewSummary&&<p className={reviewSummary.needsInput||reviewSummary.remaining?styles.progress:"form-success"} role="status">AI reviewed {reviewSummary.reviewed} {reviewSummary.reviewed===1?"email":"emails"}: {reviewSummary.updated} stage {reviewSummary.updated===1?"update":"updates"}, {reviewSummary.unchanged} left unchanged, {reviewSummary.ignored} not application updates, {reviewSummary.needsInput} still {reviewSummary.needsInput===1?"needs":"need"} your input.{reviewSummary.remaining>0?` ${reviewSummary.remaining} selected emails remain for another review.`:""}</p>}
    {status&&<GmailInboxActivity recentEvents={status.recentEvents} emailAddress={status.emailAddress} onReview={status.connected?(id)=>{void review([id]);}:undefined} reviewPending={pending} onResolve={resolve} applications={applications}/>}
  </section>;
}
