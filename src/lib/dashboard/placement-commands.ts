import { DashboardError } from "./read-model";
import type { DashboardCommandResult,DashboardSnapshot } from "./types";
import type { DashboardIntent } from "./command";
import type { WorkspaceActor } from "../workspace/schemas";
import type { CandidateMatchRequest,CandidateMatchResponse } from "../candidate-matching/schemas";
import type { PlacementIntelligence } from "../placement-intelligence/schemas";

export type PlacementCommandDependencies={
  matchCandidates?(actor:WorkspaceActor,input:CandidateMatchRequest,onProgress?:(message:string)=>void):Promise<CandidateMatchResponse>;
  readIntelligence?(actor:WorkspaceActor):Promise<PlacementIntelligence>;
};
export const isSemanticCandidateRequest=(text:string)=>/\b(?:rank|match|shortlist)\b.{0,120}\b(?:candidates?|applicants?|students?)\b/i.test(text);
export const isIntelligenceRequest=(text:string)=>/^(?:show(?: our| my)? placement insights|diagnose (?:our |the )?placement pipeline|show placement bottlenecks|recommend placement next steps)[.!?]?$/i.test(text.trim());
export function matchingTarget(snapshot:DashboardSnapshot,request:{text:string;jobId?:string}) {
  if(snapshot.role==="student")throw new DashboardError("COMMAND_FORBIDDEN","Candidate ranking is available to placement officers and company representatives.",403);
  if(request.jobId) {
    const target=snapshot.jobs.find((job)=>job.id===request.jobId);
    if(!target)throw new DashboardError("MATCH_ROLE_UNAVAILABLE","Choose a role in your assigned workspace.",403);
    return target;
  }
  const named=request.text.replace(/^(?:rank|match|shortlist)\s+(?:candidates?|applicants?|students?)\s+(?:for|against)\s+/i,"").replace(/\s+(?:with minimum cgpa|requiring|using github)\b.*/i,"").trim().toLowerCase();
  const exact=snapshot.jobs.filter((job)=>job.title.toLowerCase()===named);
  const matches=exact.length?exact:snapshot.jobs.filter((job)=>request.text.toLowerCase().includes(job.title.toLowerCase()));
  if(matches.length!==1)throw new DashboardError("MATCH_ROLE_REQUIRED","Choose a role in the semantic matching section, or name one unambiguous saved role.",400);
  return matches[0];
}
export function simpleMatchingRequest(snapshot:DashboardSnapshot,request:{text:string;jobId?:string}) {
  const target=matchingTarget(snapshot,request);
  return ["Rank candidates for ","Match candidates for ","Rank applicants for "].some((prefix)=>request.text.trim().toLowerCase()===(prefix+target.title).toLowerCase());
}
export async function runMatchingCommand(snapshot:DashboardSnapshot,request:{text:string;jobId?:string},intent:DashboardIntent,dependencies:PlacementCommandDependencies,status:(message:string)=>void):Promise<DashboardCommandResult> {
  const target=matchingTarget(snapshot,request);
  if(snapshot.mode==="demo")return {kind:"help",title:"Semantic matching needs sign-in",message:"Fictional previews do not run the local model or create embeddings. Open your assigned real workspace to match a saved role.",mode:"demo",items:[]};
  if(!dependencies.matchCandidates)throw new DashboardError("MATCH_UNAVAILABLE","Semantic matching is unavailable. Use the existing candidate filters and retry later.",503);
  const same=(left:string,right:string)=>left.normalize("NFKC").trim().toLowerCase()===right.normalize("NFKC").trim().toLowerCase();
  if(intent.stage||intent.outreachStage||intent.channel||intent.location||intent.workPolicy||intent.headcountRange||intent.alumniOnly||intent.seniority||intent.myCollegeOnly&&snapshot.role!=="tpo"||intent.companyName&&!same(intent.companyName,target.companyName)||intent.jobQuery&&!same(intent.jobQuery,target.title))throw new DashboardError("MATCH_FILTER_UNSUPPORTED","This ranking supports the selected role, minimum CGPA and required skills or GitHub technologies. Other requested filters cannot be applied here. Use the candidate/application filters, or remove those constraints and retry.",400);
  const report=await dependencies.matchCandidates({userId:snapshot.viewer.id,role:snapshot.role},{jobId:target.id,minCgpa:intent.minCgpa,requiredGithubTech:intent.verifiedCodeOnly?intent.terms:[],requiredSkills:intent.verifiedCodeOnly?[]:intent.terms,githubEvidenceOnly:intent.verifiedCodeOnly},status);
  return {kind:"candidates",title:`Semantic matches · ${report.jobTitle}`,mode:"live",message:`${report.coverage.ranked} candidates ranked by local semantic similarity. ${report.coverage.pending} still need preparation.${report.coverage.partial?" This is a partial result; continue preparation in the matching section.":""} Similarity is relatedness to the saved JD, not a hiring probability.`,items:report.candidates.slice(0,30).map((row)=>({id:row.id,title:row.fullName,subtitle:row.collegeName,detail:`${row.explanation?`${row.explanation.summary} `:""}Semantic similarity: ${row.similarity.toFixed(3)}. Evidenced skills: ${row.matchedSkills.join(", ")||"none recorded"}. Missing skill evidence: ${row.missingSkills.join(", ")||"none identified"}. ${row.eligibilityNotes.join(" ")}`,badge:row.inputLimited?"Limited source text":"Saved evidence",...(row.projects[0]?{href:row.projects[0].url}:{})}))};
}
export async function runIntelligenceCommand(snapshot:DashboardSnapshot,intent:DashboardIntent,dependencies:PlacementCommandDependencies):Promise<DashboardCommandResult> {
  if(snapshot.role==="student")throw new DashboardError("COMMAND_FORBIDDEN","Placement insights are available in the placement and company workspaces.",403);
  if(snapshot.mode==="demo")return {kind:"help",title:"Placement insights need sign-in",message:"Live historical diagnoses and sourced next steps require your assigned real workspace. Preview counts are fictional.",mode:"demo",items:[]};
  const constrained=Object.entries(intent).some(([key,value])=>key!=="action"&&value!==null&&value!==false&&(!Array.isArray(value)||value.length>0));
  if(constrained)throw new DashboardError("INTELLIGENCE_FILTER_UNSUPPORTED","Placement insights cover your authorized workspace. This view cannot apply the requested subset filters. Use the application filters for that subset, or ask “Show placement insights” for the workspace report.",400);
  if(!dependencies.readIntelligence)throw new DashboardError("INTELLIGENCE_UNAVAILABLE","Placement insights could not be loaded. Retry from your assigned workspace.",503);
  const report=await dependencies.readIntelligence({userId:snapshot.viewer.id,role:snapshot.role});
  return {kind:"summary",title:"Placement insights",mode:"live",message:`${report.summary.submitted} submitted applications; ${report.summary.stale} active records have no update for at least 14 days. Assessment observations use a ${report.windowDays}-day window.${report.coverage.limited?" Coverage is limited; review the panel before drawing conclusions.":""}`,items:report.insights.map((row)=>({id:row.id,title:row.title,subtitle:row.category,detail:row.detail,href:row.href,sources:row.sources.map((source)=>({url:source.url,title:`Source checked ${source.checkedAt.slice(0,10)}`}))}))};
}
