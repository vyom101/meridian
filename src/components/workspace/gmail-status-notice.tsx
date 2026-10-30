import { describeGmailIssue,isGmailProgress } from "@/lib/gmail/readiness";
import styles from "./gmail-connection-panel.module.css";

export function GmailStatusNotice({code}:{code?:string|null}) {
  if(!code)return null;
  return <p className={isGmailProgress(code)?styles.progress:"form-error"} role="status">{describeGmailIssue(code)}</p>;
}
