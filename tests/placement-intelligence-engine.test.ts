import { describe, expect, it } from "vitest";
import { buildPlacementIntelligence, type IntelligenceInput, type IntelligenceApplication, type IntelligenceEvent } from "../src/lib/placement-intelligence/engine";

const now=new Date("2026-10-26T12:00:00Z"), job="43000000-0000-4000-8000-000000000001", company="23000000-0000-4000-8000-000000000001";
const input=():IntelligenceInput=>({role:"tpo",collegeName:"Assigned College",applications:[],students:[],events:[],drives:[],leads:[],totalApplications:0,limited:false});
const application=(id:string,stage="oa_received"):IntelligenceApplication=>({id,studentId:id,jobId:job,jobTitle:"Graduate Developer",companyId:company,companyName:"Employer",stage,updatedAt:"2026-10-01T12:00:00Z"});
const event=(id:string,toStage:string,sequence:number,fromStage:string|null="applied",occurredAt="2026-10-02T12:00:00Z"):IntelligenceEvent=>({applicationId:id,sequence,fromStage,toStage,source:"tracker",occurredAt});
function cohort(progressed:number,rejected:number,unresolved=0) {
  const data=input();
  for(let index=0;index<progressed+rejected+unresolved;index++) {
    const id=`app-${index}`,stage=index<progressed?"interview_scheduled":index<progressed+rejected?"rejected":"oa_received";
    data.applications.push(application(id,stage));data.events.push(event(id,"oa_received",1));
    if(stage!=="oa_received")data.events.push(event(id,stage,2,"oa_received","2026-10-03T12:00:00Z"));
  } data.totalApplications=data.applications.length; return data;
}

describe("observed placement intelligence",()=>{
  it("uses unique resolved assessment observations and excludes unresolved applications from the support rate",()=>{
    const result=buildPlacementIntelligence(cohort(1,4,3),now);
    expect(result.assessments[0]).toMatchObject({progressed:1,rejected:4,unresolved:3,rate:0.2,supportRecommended:true});
    expect(result.insights.some((row)=>row.category==="support")).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/failed the assessment|failure rate/i);
  });
  it.each([[2,3],[0,4],[2,2]])("does not exaggerate support signals at the sample/40%% boundary: %s progressed, %s rejected",(progressed,rejected)=>{
    expect(buildPlacementIntelligence(cohort(progressed,rejected),now).assessments[0].supportRecommended).toBe(false);
  });
  it("retains progression when rejection occurs after an interview",()=>{
    const data=cohort(1,0);data.applications[0].stage="rejected";
    data.events.push(event("app-0","rejected",3,"interview_scheduled","2026-10-04T12:00:00Z"));
    expect(buildPlacementIntelligence(data,now).assessments[0]).toMatchObject({progressed:1,rejected:0});
  });
  it("does not manufacture history from baselines, backward corrections or out-of-order timestamps",()=>{
    const data=cohort(0,3);
    data.events[0].source="legacy_baseline";
    data.events[2].occurredAt="2026-10-05T12:00:00Z";
    data.events.push(event("app-2","applied",3,"rejected","2026-10-05T12:00:00Z"));data.applications[2].stage="applied";
    const result=buildPlacementIntelligence(data,now);
    expect(result.assessments[0]).toMatchObject({progressed:0,rejected:0,excluded:3,rate:null,supportRecommended:false});
  });
  it("ignores duplicate/self transitions without double-counting observations",()=>{
    const data=cohort(1,0);data.events.push({...data.events[1],sequence:3});
    data.events.splice(1,0,event("app-0","oa_received",1.5,"oa_received"));
    expect(buildPlacementIntelligence(data,now).assessments[0]).toMatchObject({progressed:1,rejected:0,excluded:0});
  });
  it("separates stale active records from terminal and unknown timestamps",()=>{
    const data=input();data.applications=[application("stale","applied"),application("terminal","offer_received"),{...application("unknown"),updatedAt:null},{...application("recent"),updatedAt:"2026-10-25T00:00:00Z"}];
    const result=buildPlacementIntelligence(data,now);
    expect(result.insights.filter((row)=>row.category==="stale")).toHaveLength(1);
    expect(result.insights.find((row)=>row.category==="stale")?.detail).toContain("1 active application");
  });
  it("suggests only sourced current uncontacted leads and deduplicates them",()=>{
    const data=input();const lead={id:"lead",companyId:company,kind:"company" as const,name:"Public Employer",detail:"Published company lead",href:"https://employer.example",sources:[{url:"https://employer.example/about",checkedAt:"2026-10-25T12:00:00Z"}]};
    data.leads=[lead,lead,{...lead,id:"old",sources:[{url:lead.href,checkedAt:"2020-01-01T00:00:00Z"}]},{...lead,id:"unsupported",sources:[]}];
    expect(buildPlacementIntelligence(data,now).insights.filter((row)=>row.category==="outreach")).toHaveLength(1);
    data.role="company";expect(buildPlacementIntelligence(data,now).insights.some((row)=>row.category==="outreach")).toBe(false);
  });
  it("returns honest empty/insufficient-history output instead of invented trends",()=>{
    const data=input();data.applications=[application("legacy")];
    const result=buildPlacementIntelligence(data,now);
    expect(result.assessments[0].rate).toBeNull();
    expect(result.insights.some((row)=>row.category==="coverage")).toBe(true);
    expect(result.summary.submitted).toBe(1);
  });
  it("checks campus deadlines in their saved timezone and excludes expired/draft drives and submitted students",()=>{
    const data=input();
    const drive={id:"drive",jobId:job,companyId:company,companyName:"Employer",companyDomain:"employer.example",collegeName:"Assigned College",title:"Graduate role",description:"Employer supplied graduate role description.",location:"Mumbai",workPolicy:"onsite" as const,status:"open" as const,descriptionOrigin:"provided" as const,sourceUrl:null,sourceNote:"Provided by employer",applicationUrl:null,applicationInstructions:"Contact your officer",scheduledAt:null,applicationDeadline:"2026-10-27T18:30:00Z",timeZone:"Asia/Kolkata",minCgpa:8,graduationYears:[2027],eligibilityNotes:"",revision:1,updatedAt:now.toISOString(),eligibility:null,application:null};
    data.drives=[drive,{...drive,id:"expired",applicationDeadline:"2026-10-25T00:00:00Z"},{...drive,id:"draft",status:"draft"}];
    data.students=[{id:"saved",collegeName:"Assigned College",cgpa:8.5,graduationYear:2027},{id:"applied",collegeName:"Assigned College",cgpa:8.5,graduationYear:2027},{id:"ineligible",collegeName:"Assigned College",cgpa:7,graduationYear:2027},{id:"foreign",collegeName:"Other College",cgpa:9,graduationYear:2027}];
    data.applications=[application("saved","saved"),application("applied","applied")];
    data.totalApplications=data.applications.length;
    const result=buildPlacementIntelligence(data,now).insights.filter((row)=>row.category==="deadline");
    expect(result).toHaveLength(1);expect(result[0].detail).toContain("1 visible student");expect(result[0].detail).toMatch(/28 Oct.*Asia\/Kolkata/);
    data.totalApplications=501;data.limited=true;
    const partial=buildPlacementIntelligence(data,now).insights.find((row)=>row.category==="deadline");
    expect(partial?.detail).not.toMatch(/without a recorded submission|visible students?/);
    expect(partial?.detail).toMatch(/submission coverage is incomplete/i);
  });
  it("deduplicates published source links within a recommendation",()=>{
    const data=input(),source={url:"https://employer.example/about",checkedAt:"2026-10-25T00:00:00Z"};
    data.leads=[{id:"lead",companyId:company,kind:"company",name:"Employer",detail:"Public lead",href:"https://employer.example",sources:[source,source]}];
    expect(buildPlacementIntelligence(data,now).insights.find((row)=>row.category==="outreach")?.sources).toEqual([source]);
  });
  it("leaves room for alumni introductions when many companies have fresh evidence",()=>{
    const data=input(),source={url:"https://employer.example/about",checkedAt:"2026-10-25T00:00:00Z"};
    data.leads=Array.from({length:12},(_,index)=>({id:`company-${index}`,companyId:company,kind:"company" as const,name:`Employer ${index}`,detail:"Published company",href:"https://employer.example",sources:[source]}));
    data.leads.push({id:"alumnus",companyId:company,kind:"alumni",name:"Published VP",detail:"Published college/role evidence",href:"https://www.linkedin.com/in/published-vp",sources:[source]});
    const result=buildPlacementIntelligence(data,now);
    expect(result.insights.some((row)=>row.category==="alumni")).toBe(true);
    expect(result.insights.filter((row)=>row.category==="outreach")).toHaveLength(5);
  });
});
