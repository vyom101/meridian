import { describe,expect,it,vi } from "vitest";
vi.mock("server-only",()=>({}));
import { createGmailHandlers } from "../src/lib/gmail/handlers";
import type { WorkspaceAccount } from "../src/lib/auth/types";
import { DashboardError } from "../src/lib/dashboard/read-model";

const config={appUrl:"http://127.0.0.1:3000",clientId:"client",clientSecret:"synthetic",sessionSecret:"a-long-session-secret-over-thirty-two-bytes"};
const student:WorkspaceAccount={userId:"10000000-0000-4000-8000-000000000001",role:"student",email:"student@example.com",collegeName:"College",companyId:null,fullName:"Student",profileComplete:true,collegeSharing:false};
const makeRequest=(value:unknown={messageIds:["aabb"],consent:true},origin=config.appUrl)=>new Request(config.appUrl+"/api/integrations/gmail/review",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(value)});
describe("Gmail AI review endpoint",()=>{
  function setup(account=student) {
    const reviewer=vi.fn(async()=>({reviewed:1,updated:0,unchanged:0,ignored:0,needsInput:1,remaining:0}));
    const handlers=createGmailHandlers({config:()=>config,requireSession:async()=>account,reviewer});
    return {handlers,reviewer};
  }
  it("binds the selected messages to the authenticated student and forbids caching",async()=>{
    const s=setup();const response=await s.handlers.review(makeRequest());
    expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("no-store");
    expect(s.reviewer).toHaveBeenCalledWith(student.userId,["aabb"]);
    expect(await response.json()).toMatchObject({reviewed:1,needsInput:1});
  });
  it.each([{messageIds:["aabb"]},{messageIds:["aabb"],consent:false},{messageIds:["aabb"],consent:true,studentId:"injected"},{messageIds:["1","2","3","4"],consent:true}])("rejects missing consent and unbounded/substituted inputs",async(value)=>{
    const s=setup();expect((await s.handlers.review(makeRequest(value))).status).toBe(400);expect(s.reviewer).not.toHaveBeenCalled();
  });
  it("rejects cross-origin, non-student and unsigned requests before any mailbox access",async()=>{
    const s=setup();expect((await s.handlers.review(makeRequest(undefined,"https://evil.example"))).status).toBe(403);expect(s.reviewer).not.toHaveBeenCalled();
    const t=setup({...student,role:"tpo"});expect((await t.handlers.review(makeRequest())).status).toBe(403);expect(t.reviewer).not.toHaveBeenCalled();
    const handlers=createGmailHandlers({config:()=>config,requireSession:async()=>{throw new DashboardError("AUTH_REQUIRED","Sign in",401);},reviewer:s.reviewer});
    expect((await handlers.review(makeRequest())).status).toBe(401);expect(s.reviewer).not.toHaveBeenCalled();
  });
});

describe("human Gmail review endpoint",()=>{
  const input={messageId:"aabb",choice:"announcement",confirmed:true};
  it("saves only the authenticated student's explicit choice without invoking AI",async()=>{
    const resolver=vi.fn(async()=>({outcome:"resolved",applicationId:null,notification:"Reviewed by you: Announcement.",duplicate:false}));
    const reviewer=vi.fn();
    const handlers=createGmailHandlers({config:()=>config,requireSession:async()=>student,resolver,reviewer});
    const result=await handlers.resolve(makeRequest(input));
    expect(result.status).toBe(200);expect(result.headers.get("cache-control")).toBe("no-store");
    expect(resolver).toHaveBeenCalledWith(student.userId,input);expect(reviewer).not.toHaveBeenCalled();
  });
  it.each([{...input,confirmed:false},{...input,studentId:"injected"},{...input,choice:"application"}])("rejects incomplete or substituted choices",async(value)=>{
    const resolver=vi.fn();const handlers=createGmailHandlers({config:()=>config,requireSession:async()=>student,resolver});
    expect((await handlers.resolve(makeRequest(value))).status).toBe(400);expect(resolver).not.toHaveBeenCalled();
  });
  it("rejects cross-origin and non-student requests before saving",async()=>{
    const resolver=vi.fn();const handlers=createGmailHandlers({config:()=>config,requireSession:async()=>student,resolver});
    expect((await handlers.resolve(makeRequest(input,"https://evil.example"))).status).toBe(403);
    const tpo=createGmailHandlers({config:()=>config,requireSession:async()=>({...student,role:"tpo"}),resolver});
    expect((await tpo.resolve(makeRequest(input))).status).toBe(403);expect(resolver).not.toHaveBeenCalled();
  });
});
