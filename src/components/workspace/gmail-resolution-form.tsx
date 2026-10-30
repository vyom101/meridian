"use client";

import { useId,useState,type FormEvent } from "react";
import type { GmailResolution,GmailResolutionApplication } from "@/lib/gmail/resolution-contracts";
import { stageLabels,stageOrder } from "@/lib/dashboard/presentation";
import type { ApplicationStage } from "@/lib/dashboard/types";
import styles from "./gmail-connection-panel.module.css";

export function GmailResolutionForm({messageId,applications,onResolve,pending=false}:{
  messageId:string;applications:GmailResolutionApplication[];onResolve:(value:GmailResolution)=>Promise<void>;pending?:boolean;
}) {
  const fieldId=useId();
  const [choice,setChoice]=useState<""|"announcement"|"not_recruitment"|"application">("");
  // Snapshot the chosen application at selection time. An automatic dashboard
  // refresh must not silently change the optimistic-concurrency precondition.
  const [selected,setSelected]=useState<GmailResolutionApplication|null>(null);
  const [stage,setStage]=useState<ApplicationStage|"">("");
  const [note,setNote]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(pending||!choice||!confirmed||choice==="application"&&!selected)return;
    const base={messageId,confirmed:true as const,...(note.trim()?{note:note.trim()}:{})};
    if(choice==="application"&&selected)await onResolve({...base,choice,applicationId:selected.id,stage:stage||null,expectedStage:selected.stage??"saved",expectedUpdatedAt:selected.updatedAt});
    else if(choice==="announcement"||choice==="not_recruitment")await onResolve({...base,choice});
  }
  return <details className={styles.resolution}>
    <summary className="subtle-button">Resolve email</summary>
    <form onSubmit={submit} aria-busy={pending} aria-label="Resolve flagged email">
      <p>Tell us what this email means for you. Your choice is saved as a manual review. No email text is sent to AI for this step.</p>
      <fieldset disabled={pending}>
        <label htmlFor={`${fieldId}-choice`}>What kind of email is this?</label>
        <select id={`${fieldId}-choice`} value={choice} required onChange={(event)=>{setChoice(event.target.value as typeof choice);setConfirmed(false);}}>
          <option value="">Choose how to resolve it</option>
          <option value="announcement">Hiring announcement — no personal stage update</option>
          <option value="not_recruitment">Not an application update</option>
          <option value="application">My application — choose the company and role</option>
        </select>
        {choice==="application"&&<>
          <label htmlFor={`${fieldId}-application`}>Which saved application?</label>
          <select id={`${fieldId}-application`} value={selected?.id??""} required onChange={(event)=>{setSelected(applications.find((app)=>app.id===event.target.value)??null);setStage("");setConfirmed(false);}}>
            <option value="">Choose your application</option>
            {applications.map((app)=><option key={app.id} value={app.id}>{app.companyName} — {app.jobTitle} · {stageLabels[app.stage??"saved"]}</option>)}
          </select>
          {!applications.length&&<p>Save the real company and role under <a href="#applications">Your applications</a> first, then return to this form.</p>}
          {selected&&<>
            <label htmlFor={`${fieldId}-stage`}>Application stage</label>
            <select id={`${fieldId}-stage`} value={stage} onChange={(event)=>{setStage(event.target.value as ApplicationStage|"");setConfirmed(false);}}>
              <option value="">Keep current stage: {stageLabels[selected.stage??"saved"]}</option>
              {stageOrder.map((value)=><option key={value} value={value}>{stageLabels[value]}</option>)}
            </select>
            <p>Choose a new stage only if you have verified it for your own candidacy. This records your current stage as a manual update.</p>
          </>}
        </>}
        <label htmlFor={`${fieldId}-note`}>Add a short clarification (optional)</label>
        <textarea id={`${fieldId}-note`} value={note} maxLength={500} rows={2} onChange={(event)=>setNote(event.target.value)}/>
        <label className={styles.checkbox}><input type="checkbox" checked={confirmed} required onChange={(event)=>setConfirmed(event.target.checked)}/><span>I checked this email and confirm this choice applies to me.</span></label>
        <button className="primary-button" type="submit" disabled={pending||!choice||!confirmed||choice==="application"&&!selected}>{pending?"Please wait…":"Save review"}</button>
      </fieldset>
    </form>
  </details>;
}
