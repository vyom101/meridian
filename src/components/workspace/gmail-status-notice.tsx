"use client";

import { useState } from "react";
import { describeGmailIssue,isGmailProgress,isGmailReconnectRequired } from "@/lib/gmail/readiness";
import styles from "./gmail-connection-panel.module.css";

export function GmailStatusNotice({code,pending=false}:{code?:string|null;pending?:boolean}) {
  const [consent,setConsent]=useState(false);
  if(!code)return null;
  if(isGmailReconnectRequired(code))return <div>
    <p className="form-error" role="status">{describeGmailIssue(code)}</p>
    <form action="/api/integrations/gmail/connect" method="post" className={styles.consent}>
      <label className={styles.checkbox}><input type="checkbox" checked={consent} onChange={(event)=>setConsent(event.target.checked)} required/><span>I agree to renew read-only Gmail access and AI analysis of new email text for application tracking.</span></label>
      <button className="primary-button" type="submit" disabled={!consent||pending}>Reconnect Gmail</button>
    </form>
  </div>;
  return <p className={isGmailProgress(code)?styles.progress:"form-error"} role="status">{describeGmailIssue(code)}</p>;
}
