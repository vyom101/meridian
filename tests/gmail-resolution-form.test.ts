import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe,expect,it } from "vitest";
import { GmailResolutionForm } from "../src/components/workspace/gmail-resolution-form";
import { GmailInboxActivity } from "../src/components/workspace/gmail-inbox-activity";

describe("giving input on flagged emails",()=>{
  it("provides a real form with explicit choices, an optional note and confirmation",()=>{
    const html=renderToStaticMarkup(createElement(GmailResolutionForm,{messageId:"aabb",applications:[],onResolve:async()=>{},pending:false}));
    expect(html).toContain("Resolve email");expect(html).toContain("What kind of email is this?");
    expect(html).toContain("Hiring announcement");expect(html).toContain("My application");
    expect(html).toContain("Add a short clarification");expect(html).toContain("Save review");
    expect(html).toContain("I checked this email");expect(html).toContain("No email text is sent to AI");
  });
  it("keeps human-resolved announcements visible without repeatedly asking for input",()=>{
    const html=renderToStaticMarkup(createElement(GmailInboxActivity,{emailAddress:null,recentEvents:[{messageId:"aabb",outcome:"resolved",notification:"Reviewed by you: Marked as a hiring announcement.",applicationId:null,createdAt:new Date().toISOString()}],onReview:()=>{},onResolve:async()=>{},applications:[]}));
    expect(html).toContain("Reviewed by you");expect(html).not.toContain("Needs your input");
    expect(html).not.toContain("Ask AI to review");expect(html).not.toContain("Resolve email");
    expect(html).toContain("Review complete");expect(html).not.toContain("AI review complete");
  });
});
