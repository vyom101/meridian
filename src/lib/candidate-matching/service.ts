import { candidateMatchRequestSchema, candidateMatchResponseSchema } from "./schemas";
import { MODEL_ID, type EmbeddingClient } from "./embeddings";
import { canonicalTechnology, knownTechnologyNames } from "../github/evidence";
import type { CandidateMatchingStore } from "./store";
import { explainMatch, relevantProjects } from "./explain";
import type { WorkspaceActor } from "../workspace/schemas";

export function createCandidateMatchingService({store,embeddings}:{store:CandidateMatchingStore;embeddings:EmbeddingClient}) {
  return {async match(actor:WorkspaceActor,value:unknown,status:(message:string)=>void=()=>{}) {
    const request=candidateMatchRequestSchema.parse(value);
    const initial=await store.load(actor,request);
    status("Checking current role and candidate evidence caches.");
    if(!initial.job.cache&&initial.candidates.length) {
      status("Preparing the saved role with the local semantic model.");
      await store.saveJob(actor,request,initial.job.document.fingerprint,await embeddings.embed(initial.job.document.text));
    }
    let prepared=0;
    for(const candidate of initial.candidates.filter((row)=>!row.cache).slice(0,20)) {
      status(`Preparing candidate evidence ${prepared+1} of at most 20 in this batch.`);
      if(await store.saveProfile(actor,request,candidate.id,candidate.document.fingerprint,await embeddings.embed(candidate.document.text)))prepared++;
    }
    const {scope,rows}=await store.ranked(actor,request);
    const keywords=[...new Set([...scope.job.keywords,...knownTechnologyNames.filter((term)=>new RegExp(`(?<![\\w])${term.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}(?![\\w])`,"i").test(scope.job.description))])];
    const candidates=rows.flatMap((rank)=>{
      const candidate=scope.candidates.find((row)=>row.id===rank.id);if(!candidate?.cache)return [];
      const skills=new Set([...candidate.skills,...candidate.projects.flatMap((project)=>project.technologies)].map(canonicalTechnology));
      return [{id:candidate.id,fullName:candidate.fullName,collegeName:candidate.collegeName,cgpa:candidate.cgpa,similarity:Math.max(-1,Math.min(1,Number(rank.similarity))),matchedSkills:keywords.filter((term)=>skills.has(canonicalTechnology(term))),missingSkills:keywords.filter((term)=>!skills.has(canonicalTechnology(term))),projects:relevantProjects(candidate.projects,keywords),eligibilityNotes:candidate.eligibilityNotes,inputLimited:candidate.document.limited||candidate.cache.inputLimited,explanation:explainMatch(candidate,keywords)}];
    });
    return candidateMatchResponseSchema.parse({jobId:scope.job.id,jobTitle:scope.job.title,model:MODEL_ID,generatedAt:new Date().toISOString(),candidates,coverage:{total:scope.total,scanned:scope.scanned,eligible:scope.candidates.length,ranked:candidates.length,pending:scope.candidates.length-candidates.length,prepared,partial:scope.total>scope.scanned||candidates.length<scope.candidates.length,jobInputLimited:scope.job.document.limited||!!scope.job.cache?.inputLimited}});
  }};
}
