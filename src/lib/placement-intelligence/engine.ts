import { campusEligibility } from "../campus/eligibility";
import type { CampusDrive } from "../campus/types";
import { submittedApplicationStages } from "../dashboard/read-model";
import { publicSourceUrlSchema } from "../workspace/schemas";
import { placementIntelligenceSchema, type PlacementIntelligence } from "./schemas";

export type IntelligenceApplication={id:string;studentId:string|null;jobId:string|null;jobTitle:string;companyId:string|null;companyName:string;stage:string|null;updatedAt:string|null};
export type IntelligenceEvent={applicationId:string;sequence:number;fromStage:string|null;toStage:string;source:string;occurredAt:string};
export type IntelligenceLead={id:string;companyId:string;kind:"company"|"alumni";name:string;detail:string;href:string;sources:{url:string;checkedAt:string}[]};
export type IntelligenceInput={role:"tpo"|"company";collegeName:string;applications:IntelligenceApplication[];students:{id:string;collegeName:string;cgpa:number|null;graduationYear:number|null}[];events:IntelligenceEvent[];drives:CampusDrive[];leads:IntelligenceLead[];totalApplications:number;limited:boolean};
const DAY=86_400_000;
const stageRank:Record<string,number>={saved:0,applied:1,oa_received:2,interview_scheduled:3,offer_received:4,rejected:5};
const submitted=new Set<string>(submittedApplicationStages);

function assessmentState(application:IntelligenceApplication,events:IntelligenceEvent[],now:number):"progressed"|"rejected"|"unresolved"|"excluded"|null {
  const relevant=events.some((row)=>row.toStage==="oa_received")||application.stage==="oa_received";
  if(!relevant)return null;
  let lastTime=-Infinity,previous:string|null=null,observed=false,progressed=false,rejected=false;
  const seen=new Set<string>();
  for(const row of [...events].sort((a,b)=>a.sequence-b.sequence)) {
    const key=JSON.stringify([row.fromStage,row.toStage,row.source,row.occurredAt]);
    if(seen.has(key))continue;seen.add(key);
    const time=Date.parse(row.occurredAt);
    if(!Number.isFinite(time)||time>now||time<lastTime||!Object.hasOwn(stageRank,row.toStage))return "excluded";
    lastTime=time;
    if(row.source==="legacy_baseline"){previous=row.toStage;continue;}
    if(row.fromStage===row.toStage)continue;
    if(previous!==null&&row.fromStage!==previous)return "excluded";
    if(row.fromStage!==null&&(!Object.hasOwn(stageRank,row.fromStage)||stageRank[row.toStage]<stageRank[row.fromStage]))return "excluded";
    if(row.toStage==="oa_received"&&time>=now-90*DAY)observed=true;
    if(observed&&["interview_scheduled","offer_received"].includes(row.toStage))progressed=true;
    if(observed&&row.toStage==="rejected"&&row.fromStage==="oa_received"&&!progressed)rejected=true;
    previous=row.toStage;
  }
  if(!observed||previous!==application.stage)return "excluded";
  return progressed?"progressed":rejected?"rejected":"unresolved";
}

/** Numbers and recommendation rules are source-driven; no LLM decides metrics. */
export function buildPlacementIntelligence(input:IntelligenceInput,now=new Date()):PlacementIntelligence {
  const timestamp=now.getTime(),href=input.role==="tpo"?"#students":"#candidates";
  const stages={saved:0,applied:0,oa_received:0,interview_scheduled:0,offer_received:0,rejected:0,not_set:0};
  const applications=[...new Map(input.applications.map((row)=>[row.id,row])).values()];
  for(const row of applications)stages[(row.stage&&Object.hasOwn(stages,row.stage)?row.stage:"not_set") as keyof typeof stages]++;
  const histories=new Map<string,IntelligenceEvent[]>();
  for(const row of input.events){const list=histories.get(row.applicationId)??[];list.push(row);histories.set(row.applicationId,list);}
  const groups=new Map<string,PlacementIntelligence["assessments"][number]>();
  for(const row of applications) {
    const state=assessmentState(row,histories.get(row.id)??[],timestamp);if(state===null)continue;
    const key=row.jobId??`${row.companyName}:${row.jobTitle}`;
    const group=groups.get(key)??{jobId:row.jobId??"",jobTitle:row.jobTitle,companyName:row.companyName,progressed:0,rejected:0,unresolved:0,excluded:0,rate:null,supportRecommended:false};
    group[state]++;groups.set(key,group);
  }
  const assessments=[...groups.values()].map((row)=>{const resolved=row.progressed+row.rejected;return {...row,rate:resolved?row.progressed/resolved:null,supportRecommended:resolved>=5&&row.rejected>=3&&row.progressed/resolved<0.4};});
  const insights:PlacementIntelligence["insights"]=[];
  for(const group of assessments.filter((row)=>row.supportRecommended))insights.push({id:`support:${group.jobId}`,category:"support",title:`Review assessment support · ${group.companyName}`,detail:`${group.progressed} of ${group.progressed+group.rejected} resolved observations progressed beyond assessment for ${group.jobTitle}; ${group.rejected} were rejected directly after assessment. ${group.unresolved} remain unresolved and ${group.excluded} histories were excluded. This suggests a support conversation, not a proven cause of rejection.`,href,sources:[]});
  const stale=applications.filter((row)=>["applied","oa_received","interview_scheduled"].includes(row.stage??"")&&row.updatedAt&&Number.isFinite(Date.parse(row.updatedAt))&&timestamp-Date.parse(row.updatedAt)>=14*DAY);
  if(stale.length)insights.push({id:"stale",category:"stale",title:"Check applications with old stage updates",detail:`${stale.length} active application${stale.length===1?"":"s"} have no recorded stage update for at least 14 days. Check their status; this does not establish that the applications failed.`,href,sources:[]});
  for(const drive of input.drives) {
    const deadline=drive.applicationDeadline?Date.parse(drive.applicationDeadline):NaN;
    if(drive.status!=="open"||!Number.isFinite(deadline)||deadline<=timestamp||deadline>timestamp+7*DAY)continue;
    const complete=input.totalApplications===applications.length;
    const eligible=complete?input.students.filter((student)=>student.collegeName===drive.collegeName&&campusEligibility(drive,student,now).eligible&&!applications.some((row)=>row.studentId===student.id&&row.jobId===drive.jobId&&submitted.has(row.stage??""))):[];
    const submissionDetail=complete?`${eligible.length} visible student${eligible.length===1?" meets":"s meet"} the saved CGPA/year criteria without a recorded submission. Review additional employer requirements before contacting anyone.`:"Submission coverage is incomplete, so students without submissions cannot be counted here. Review the full campus-drive applications before contacting anyone.";
    insights.push({id:`deadline:${drive.id}`,category:"deadline",title:`Upcoming deadline · ${drive.companyName}`,detail:`${drive.title} closes ${new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:drive.timeZone}).format(new Date(deadline))} (${drive.timeZone}). ${submissionDetail}`,href:"#campus-drives",sources:[]});
  }
  if(input.role==="tpo") {
    const seen=new Set<string>();let count=0;const kinds={company:0,alumni:0};
    for(const lead of input.leads) {
      const key=`${lead.kind}:${lead.id}`;if(seen.has(key)||count>=10||kinds[lead.kind]>=5||!publicSourceUrlSchema.safeParse(lead.href).success)continue;
      const supported=lead.sources.filter((source)=>{const checked=Date.parse(source.checkedAt);return publicSourceUrlSchema.safeParse(source.url).success&&Number.isFinite(checked)&&checked<=timestamp&&checked>=timestamp-180*DAY;}).sort((a,b)=>b.checkedAt.localeCompare(a.checkedAt));
      const sources=supported.filter((source,index)=>supported.findIndex((other)=>other.url===source.url)===index).slice(0,5);
      if(!sources.length)continue;seen.add(key);count++;kinds[lead.kind]++;
      insights.push({id:`lead:${key}`,category:lead.kind==="alumni"?"alumni":"outreach",title:`${lead.kind==="alumni"?"Alumni introduction":"Company outreach lead"} · ${lead.name}`,detail:lead.detail,href:lead.href,sources});
    }
  }
  const resolved=assessments.reduce((sum,row)=>sum+row.progressed+row.rejected,0);
  if(resolved<5)insights.push({id:"coverage",category:"coverage",title:"More observed history is needed",detail:`${resolved} resolved assessment-step observations are available in the last 90 days. At least 5 are needed for a support-pattern suggestion. Current stage counts alone cannot establish conversion or rejection causes.`,href,sources:[]});
  return placementIntelligenceSchema.parse({role:input.role,generatedAt:now.toISOString(),windowDays:90,summary:{students:input.students.length,applications:applications.length,submitted:applications.filter((row)=>submitted.has(row.stage??"")).length,stale:stale.length,stages},assessments,insights:insights.slice(0,30),coverage:{applicationsScanned:applications.length,totalApplications:input.totalApplications,historyApplications:applications.filter((row)=>histories.has(row.id)).length,limited:input.limited}});
}
