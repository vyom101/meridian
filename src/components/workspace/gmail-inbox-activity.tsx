import Link from "next/link";
import type { GmailConnectionStatus } from "@/lib/gmail/connection";
import { gmailActivityUrl } from "@/lib/gmail/activity";
import styles from "./gmail-connection-panel.module.css";
import { GmailResolutionForm } from "./gmail-resolution-form";
import type { GmailResolution,GmailResolutionApplication } from "@/lib/gmail/resolution-contracts";

const dateLabel=(value:string)=>new Date(value).toLocaleString([],{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});

export function GmailInboxActivity({recentEvents,emailAddress,onReview,reviewPending=false,onResolve,applications=[]}:Pick<GmailConnectionStatus,"recentEvents"|"emailAddress">&{onReview?:(messageId:string)=>void;reviewPending?:boolean;onResolve?:(value:GmailResolution)=>Promise<void>;applications?:GmailResolutionApplication[]}) {
  if(!recentEvents.length)return null;
  return <div className={styles.activity}>
    <h3>Recent inbox activity</h3>
    {recentEvents.some((event)=>event.outcome==="needs_review")&&<p>Needs review means no automatic stage update was made. Use Resolve email to mark an announcement reviewed or confirm the matching application. You can also ask AI to recheck the evidence.</p>}
    <ul>{recentEvents.map((event)=><li key={event.messageId}>
      <div>
        <strong>{event.outcome==="updated"?event.notification??"Application stage updated":event.outcome==="resolved"?"Reviewed by you":event.outcome==="ignored"?"AI reviewed · Not an application update":event.outcome==="unchanged"?"AI reviewed · No stage change":event.notification?.startsWith("AI review:")?"AI reviewed · Needs your input":"Email needs review"}</strong>
        {event.outcome!=="updated"&&<p>{event.notification??"This earlier check did not record why review was needed. No stage was changed. Open Gmail to review the message."}</p>}
        <p>First checked {dateLabel(event.createdAt)} · {event.outcome==="updated"?"Stage saved automatically":event.outcome==="needs_review"?"Needs review":event.outcome==="resolved"?"Review complete":"AI review complete"}</p>
      </div>
      {event.outcome==="needs_review"&&onResolve&&<GmailResolutionForm messageId={event.messageId} applications={applications} onResolve={onResolve} pending={reviewPending}/>}
      <div className={styles.eventActions}>
        {onReview&&event.outcome==="needs_review"&&<button type="button" className="subtle-button" disabled={reviewPending} onClick={()=>onReview(event.messageId)}>Ask AI to review<span className="sr-only"> this email first checked {dateLabel(event.createdAt)}</span></button>}
        <a href={gmailActivityUrl(emailAddress,event.threadId)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open Gmail<span className="sr-only"> (opens a new tab)</span></a>
        {event.applicationId?<Link href={`/dashboard/student/applications/${event.applicationId}`}>Open application</Link>:<a href="#applications">Review applications</a>}
      </div>
    </li>)}</ul>
  </div>;
}
