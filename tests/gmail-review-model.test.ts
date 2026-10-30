import { describe,expect,it } from "vitest";
import { createGmailReviewModel,GMAIL_REVIEW_PROMPT } from "../src/lib/gmail/review-model";
import { scriptedChat,response,jsonMessage } from "./fixtures/chat";
import { createPlacementChatModel } from "../src/lib/ai/runtime";

const input={message:{id:"aa",threadId:"bb",receivedAt:new Date(),labels:["INBOX"],subject:"Opportunity",from:"hr@example.com",body:"Please register for campus recruitment."},applications:[]};
const decision={action:"needs_input",application_id:null,new_stage:null,company_evidence:null,role_evidence:null,stage_evidence:null,personal_evidence:null,reason:"announcement_only"};
describe("one-call structured AI Gmail review",()=>{
  it("uses the existing LangChain provider with strict output, no persistence and no second model call",async()=>{
    const s=scriptedChat([response([jsonMessage(decision)])]);
    expect(await createGmailReviewModel(s.factory).review(input)).toEqual(decision);
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0]).toMatchObject({store:false,text:{format:{type:"json_schema",strict:true}}});
    expect((s.requests[0].input as {content:string}[])[0].content).toBe(GMAIL_REVIEW_PROMPT);
  });
  it("reports provider failures without leaking private response text",async()=>{
    const factory=createPlacementChatModel({apiKey:"synthetic",provider:"groq",model:"openai/gpt-oss-20b",fetch:async()=>Response.json({error:{message:"PRIVATE EMAIL",type:"rate_limit_exceeded"}},{status:429,headers:{"retry-after":"60"}})});
    let error:unknown;try{await createGmailReviewModel(factory).review(input);}catch(failure){error=failure;}
    expect(error).toMatchObject({code:"TRACKER_RATE_LIMITED"});expect(String(error)).not.toContain("PRIVATE EMAIL");
  });
  it("bounds input cost and sends only relevant application names and references",async()=>{
    const s=scriptedChat([response([jsonMessage(decision)])]);
    await createGmailReviewModel(s.factory).review({...input,message:{...input.message,body:"Employer "+"x".repeat(30_000)},applications:Array.from({length:100},(_,i)=>({id:`10000000-0000-4000-8000-${String(i).padStart(12,"0")}`,companyName:i===0?"Unrelated":"Employer",roleTitle:"Developer",threadId:null}))});
    const payload=JSON.parse((s.requests[0].input as {content:string}[])[1].content);
    expect(payload.message.body.length).toBeLessThanOrEqual(10_000);
    expect(payload.applications.length).toBeLessThanOrEqual(12);
    expect(JSON.stringify(payload.applications)).not.toContain("Unrelated");
  });
});
