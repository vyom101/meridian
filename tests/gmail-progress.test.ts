import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe,expect,it } from "vitest";
import { GmailStatusNotice } from "../src/components/workspace/gmail-status-notice";
import { describeGmailCheckResult,describeGmailIssue,describeGmailTracking,isGmailProgress } from "../src/lib/gmail/readiness";
import type { GmailConnectionStatus } from "../src/lib/gmail/connection";

const status:GmailConnectionStatus={connected:true,emailAddress:"student@example.com",mode:"poll",resyncRequired:false,recentEvents:[]};
describe("Gmail progress is distinct from a failure",()=>{
  it.each(["GMAIL_BATCH_PENDING","GMAIL_BUSY","GMAIL_HISTORY_PENDING"])("renders %s as progress without the error style",(code)=>{
    const html=renderToStaticMarkup(createElement(GmailStatusNotice,{code}));
    expect(isGmailProgress(code)).toBe(true);
    expect(html).toContain('role="status"');expect(html).not.toContain("form-error");
    expect(html).not.toMatch(/reconnect|failed/i);
  });
  it("distinguishes catching up, another active check and waiting for Google",()=>{
    expect(describeGmailIssue("GMAIL_BATCH_PENDING")).toMatch(/catching up.*minute/i);
    expect(describeGmailIssue("GMAIL_BUSY")).toMatch(/already running/i);
    expect(describeGmailIssue("GMAIL_HISTORY_PENDING")).toMatch(/waiting for Google/i);
  });
  it("does not claim completion when a manual check is throttled or unfinished",()=>{
    expect(describeGmailCheckResult({...status,throttled:true})).not.toMatch(/complete/i);
    expect(describeGmailCheckResult({...status,syncPending:true,lastErrorCode:"GMAIL_BATCH_PENDING"})).not.toMatch(/complete/i);
    expect(describeGmailCheckResult(status)).toMatch(/check complete/i);
  });
  it("continues to render real failures as errors",()=>{
    const html=renderToStaticMarkup(createElement(GmailStatusNotice,{code:"TRACKER_AUTH_FAILED"}));
    expect(isGmailProgress("TRACKER_AUTH_FAILED")).toBe(false);
    expect(html).toContain("form-error");expect(html).toContain("AI provider credentials");
  });
  it("shows a provider per-minute limit as catch-up progress, not a failure",()=>{
    const html=renderToStaticMarkup(createElement(GmailStatusNotice,{code:"TRACKER_RATE_LIMITED"}));
    expect(isGmailProgress("TRACKER_RATE_LIMITED")).toBe(true);
    expect(html).not.toContain("form-error");expect(html).toContain("Catching up");
  });
  it("offers fresh Gmail consent for expired access without asking to disconnect the saved cursor",()=>{
    const html=renderToStaticMarkup(createElement(GmailStatusNotice,{code:"GMAIL_AUTH_EXPIRED"}));
    expect(html).toContain('action="/api/integrations/gmail/connect"');
    expect(html).toContain('method="post"');
    expect(html).toContain("Reconnect Gmail");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("required");
    expect(html).toContain("disabled");
    expect(html).not.toContain("Disconnect");
    expect(describeGmailTracking({...status,lastErrorCode:"GMAIL_AUTH_EXPIRED"})).not.toMatch(/checks every minute/i);
    expect(describeGmailIssue("GMAIL_AUTH_EXPIRED")).not.toMatch(/retry shortly/i);
  });
});
