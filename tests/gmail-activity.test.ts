import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe,expect,it } from "vitest";
import { GmailInboxActivity } from "../src/components/workspace/gmail-inbox-activity";
import { gmailActivityUrl } from "../src/lib/gmail/activity";
import { ApplicationList } from "../src/components/dashboard/shared";
import { demoSnapshot } from "../src/lib/dashboard/demo";

describe("actionable Gmail review activity",()=>{
  const event={messageId:"aabb",threadId:"aabbcc",outcome:"needs_review",notification:null,applicationId:null,createdAt:"2026-10-25T08:11:00Z"};
  it("explains legacy notices honestly and gives Gmail and tracker actions",()=>{
    const html=renderToStaticMarkup(createElement(GmailInboxActivity,{emailAddress:"student@example.com",recentEvents:[event]}));
    expect(html).not.toContain("An email needs a manual application check.");
    expect(html).toContain("did not record why");expect(html).toContain("No stage was changed");
    expect(html).toContain("Open Gmail");expect(html).toContain("Review applications");expect(html).toContain("First checked");
    expect(html).toContain("#all/aabbcc");expect(html).toContain("authuser=student%40example.com");
  });
  it("renders the saved reason and retains the matched application action",()=>{
    const html=renderToStaticMarkup(createElement(GmailInboxActivity,{emailAddress:null,recentEvents:[{...event,notification:"No saved role matches this email. No stage was changed."},{...event,messageId:"updated",outcome:"updated",notification:"Developer at Acme: assessment received.",applicationId:"53000000-0000-4000-8000-000000000001"}]}));
    expect(html).toContain("No saved role matches");expect(html).toContain("Stage saved automatically");expect(html).toContain("Open application");
  });
  it("keeps mailbox and thread values inside a fixed safe Gmail URL",()=>{
    expect(gmailActivityUrl("student+test@example.com","aa11")).toBe("https://mail.google.com/mail/?authuser=student%2Btest%40example.com#all/aa11");
    const fallback=gmailActivityUrl(null,"../../evil?token=secret");
    expect(fallback).toBe("https://mail.google.com/mail/#inbox");
  });
  it("offers explicit AI review and labels dismissed or unchanged review outcomes accurately",()=>{
    const html=renderToStaticMarkup(createElement(GmailInboxActivity,{emailAddress:"student@example.com",recentEvents:[event,{...event,messageId:"ignored",outcome:"ignored",notification:"AI review: This is not an application stage update."},{...event,messageId:"unchanged",outcome:"unchanged",notification:"AI review: The matching application already has a newer stage."}],onReview:()=>{},reviewPending:false}));
    expect(html).toContain("Ask AI to review");
    expect(html).toContain("AI reviewed · Not an application update");
    expect(html).toContain("AI reviewed · No stage change");
  });
  it("jumps to the rendered application tracker without routing away or dropping the current page settings",()=>{
    const html=renderToStaticMarkup(createElement(GmailInboxActivity,{emailAddress:"student@example.com",recentEvents:[event]}));
    const href=/<a[^>]+href="([^"]+)"[^>]*>Review applications<\/a>/.exec(html)?.[1];
    expect(href).toBeDefined();
    const current=new URL("https://placement.example/dashboard/student?gmail=connected#applications");
    const destination=new URL(href!,current);
    expect(destination.pathname).toBe(current.pathname);
    expect(destination.search).toBe(current.search);
    const tracker=renderToStaticMarkup(createElement(ApplicationList,{snapshot:demoSnapshot("student"),onAsk:()=>{}}));
    expect(tracker).toContain(`id="${destination.hash.slice(1)}"`);
    expect(tracker).toContain("Your applications");
    expect(href?.startsWith("#")).toBe(true);
  });
});
