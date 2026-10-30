import { describe,expect,it } from "vitest";
import { createDashboardCommandService,parseDemoDashboardIntent } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { buildPlacementIntelligence } from "../src/lib/placement-intelligence/engine";
import type { CandidateMatchResponse } from "../src/lib/candidate-matching/schemas";
import type { WorkspaceActor } from "../src/lib/workspace/schemas";

describe("bounded coordinator matching/intelligence tools",()=>{
  it.each(["tpo","company"] as const)("binds %s semantic ranking to the selected role and trusted viewer without another intent call",async(role)=>{
    const snapshot={...demoSnapshot(role),mode:"live" as const};const job=snapshot.jobs[0];
    const calls:unknown[]=[];
    const service=createDashboardCommandService({load:async()=>snapshot,matchCandidates:async(actor,input)=>{
      calls.push({actor,input});return {jobId:job.id,jobTitle:job.title,model:"Local model",generatedAt:new Date().toISOString(),candidates:[],coverage:{total:0,scanned:0,eligible:0,ranked:0,pending:0,prepared:0,partial:false,jobInputLimited:false}} satisfies CandidateMatchResponse;
    },model:{parseIntent:async()=>{throw new Error("Built-in matching must not call the model");}}});
    const result=await service.run({role,text:`Rank candidates for ${job.title}`,jobId:job.id});
    expect(result.kind).toBe("candidates");expect(result.message).toMatch(/semantic/i);
    expect(calls).toEqual([{actor:{userId:snapshot.viewer.id,role},input:{jobId:job.id,minCgpa:null,requiredGithubTech:[],requiredSkills:[],githubEvidenceOnly:false}}]);
    await expect(service.run({role,text:"Rank candidates for a role",jobId:"44000000-0000-4000-8000-000000000099"})).rejects.toMatchObject({status:403});
  });
  it("requires an unambiguous selected role instead of guessing a target JD",async()=>{
    const snapshot={...demoSnapshot("company"),mode:"live" as const};
    const service=createDashboardCommandService({load:async()=>snapshot});
    await expect(service.run({role:"company",text:"Rank candidates for this role"})).rejects.toMatchObject({code:"MATCH_ROLE_REQUIRED"});
  });
  it.each(["tpo","company"] as const)("returns current %s metrics through the same authorized intelligence service",async(role)=>{
    const snapshot={...demoSnapshot(role),mode:"live" as const};let actor:WorkspaceActor|undefined;
    const report=buildPlacementIntelligence({role,collegeName:snapshot.viewer.collegeName,students:[],applications:[],events:[],drives:[],leads:[],totalApplications:0,limited:false});
    const service=createDashboardCommandService({load:async()=>snapshot,readIntelligence:async(value)=>{actor=value;return report;}});
    const result=await service.run({role,text:"Show placement insights"});
    expect(actor).toEqual({userId:snapshot.viewer.id,role});expect(result.title).toMatch(/insights/i);expect(result.items.some((row)=>/history/i.test(row.title))).toBe(true);
  });
  it("keeps student accounts out of candidate ranking and privileged intelligence",async()=>{
    const snapshot={...demoSnapshot("student"),mode:"live" as const};
    const service=createDashboardCommandService({load:async()=>snapshot});
    await expect(service.run({role:"student",text:"Rank candidates for this role",jobId:snapshot.jobs[0].id})).rejects.toMatchObject({status:403});
    await expect(service.run({role:"student",text:"Show placement insights"})).rejects.toMatchObject({status:403});
  });
  it("resolves an exact role title before shorter overlapping titles",async()=>{
    const snapshot={...demoSnapshot("company"),mode:"live" as const};snapshot.jobs[0].title="Engineer";snapshot.jobs[1].title="Senior Engineer";
    let selected="";
    const service=createDashboardCommandService({load:async()=>snapshot,matchCandidates:async(_actor,request)=>{selected=request.jobId;return {jobId:request.jobId,jobTitle:"Senior Engineer",model:"Local",generatedAt:new Date().toISOString(),candidates:[],coverage:{total:0,scanned:0,eligible:0,ranked:0,pending:0,prepared:0,partial:false,jobInputLimited:false}};}});
    await service.run({role:"company",text:"Rank candidates for Senior Engineer"});expect(selected).toBe(snapshot.jobs[1].id);
  });
  it("retains explicit filters from free-form semantic requests",async()=>{
    const snapshot={...demoSnapshot("company"),mode:"live" as const},job=snapshot.jobs[0];let received:unknown;
    const service=createDashboardCommandService({load:async()=>snapshot,model:{parseIntent:async()=>({...parseDemoDashboardIntent("",snapshot),action:"candidate_matching",minCgpa:9,terms:["React"],verifiedCodeOnly:true})},matchCandidates:async(_actor,request)=>{received=request;return {jobId:job.id,jobTitle:job.title,model:"Local",generatedAt:new Date().toISOString(),candidates:[],coverage:{total:0,scanned:0,eligible:0,ranked:0,pending:0,prepared:0,partial:false,jobInputLimited:false}};}});
    await service.run({role:"company",text:`Rank candidates for ${job.title} with minimum CGPA 9 and verified GitHub React`,jobId:job.id});
    expect(received).toMatchObject({jobId:job.id,minCgpa:9,requiredGithubTech:["React"],requiredSkills:[],githubEvidenceOnly:true});
  });
  it.each([
    {myCollegeOnly:true},{alumniOnly:true},{seniority:"vp_plus"},{headcountRange:"10-20"},
    {companyName:"Another Employer"},{jobQuery:"Another role"},{outreachStage:"contacted"},
  ] as const)("rejects unsupported or conflicting matching constraints %j before executing",async(constraint)=>{
    const snapshot={...demoSnapshot("company"),mode:"live" as const},job=snapshot.jobs[0];let called=false;
    const service=createDashboardCommandService({load:async()=>snapshot,model:{parseIntent:async()=>({...parseDemoDashboardIntent("",snapshot),action:"candidate_matching",...constraint})},matchCandidates:async()=>{called=true;throw new Error("Must not broaden the request");}});
    await expect(service.run({role:"company",text:"Rank candidates with additional constraints",jobId:job.id})).rejects.toMatchObject({code:"MATCH_FILTER_UNSUPPORTED"});
    expect(called).toBe(false);
  });
  it.each([{companyName:"Acme"},{terms:["React"]},{stage:"oa_received"},{myCollegeOnly:true}] as const)("rejects unsupported intelligence constraints %j before executing",async(constraint)=>{
    const snapshot={...demoSnapshot("company"),mode:"live" as const};let called=false;
    const service=createDashboardCommandService({load:async()=>snapshot,model:{parseIntent:async()=>({...parseDemoDashboardIntent("",snapshot),action:"intelligence",...constraint})},readIntelligence:async()=>{called=true;throw new Error("Must not broaden the request");}});
    await expect(service.run({role:"company",text:"Show placement bottlenecks for this subset"})).rejects.toMatchObject({code:"INTELLIGENCE_FILTER_UNSUPPORTED"});
    expect(called).toBe(false);
  });
});
