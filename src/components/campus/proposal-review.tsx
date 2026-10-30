"use client";

import { useRef, useState } from "react";
import { workspaceRequest } from "@/components/workspace/application-controls";
import type { CampusProposal } from "@/lib/campus/proposals";
import styles from "./campus.module.css";

export function CampusProposalReview({ proposal, onApplied, onDismiss }: { proposal: CampusProposal; onApplied(): void; onDismiss(): void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  async function confirm() {
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    try { await workspaceRequest("/api/campus/proposals", "POST", { token: proposal.token }); onApplied(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The change could not be saved. Please retry."); }
    finally { busy.current = false; setPending(false); }
  }
  return <div className={styles.review} aria-busy={pending}>
    <h4>{proposal.title}</h4>
    <p className="form-help">Review the target and every change. No email or message will be sent. This review expires after 15 minutes.</p>
    <dl className={styles.reviewFields}>{proposal.fields.map((field, index) => <div key={`${field.label}:${index}`}><dt>{field.label}</dt><dd><span>Before</span><p>{field.before}</p><span>After</span><p>{field.after}</p></dd></div>)}</dl>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className={styles.actions}><button type="button" className="primary-button" disabled={pending} onClick={() => void confirm()}>{pending ? "Saving…" : "Confirm change"}</button><button type="button" className="subtle-button" disabled={pending} onClick={onDismiss}>Discard</button></div>
  </div>;
}
