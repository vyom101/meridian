import { expect,it,vi } from "vitest";
import { createCvDraftService } from "../src/lib/agents/cv-generator/draft-service";
import type { ResumeTools } from "../src/lib/agents/cv-generator/service";
import { studentId,profile,repositories,target,validModelResume } from "./fixtures/resume";

const jobId="20000000-0000-4000-8000-000000000001";
function setup(){
 let entry:unknown=null;let busy=false;
 const student={id:studentId,githubUsername:"student",staticProfile:structuredClone(profile),cachedRepositories:repositories.map(r=>({...r,fetched_at:new Date().toISOString()}))};
 const cache={claim:vi.fn(async()=>{if(busy)return null;busy=true;return {leaseId:crypto.randomUUID(),entry};}),complete:vi.fn(async(_s:string,_j:string,_l:string,value:unknown)=>{entry=structuredClone(value);return true;}),release:vi.fn(async()=>{busy=false;})};
 const store={readStudent:vi.fn(async()=>structuredClone(student)),cacheGithubRepositories:vi.fn(async(_s:string,_u:string,repos:typeof repositories)=>{student.cachedRepositories=repos;})};
 const github={fetchGithubRepos:vi.fn(async()=>repositories.map(r=>({...r,fetched_at:new Date().toISOString()})))};
 const model={extractKeywords:vi.fn(async()=>({keywords:["React","TypeScript","PostgreSQL","Docker"]})),generate:vi.fn(async(_i:unknown,_k:unknown,tools:ResumeTools)=>{await tools.read_user_static_profile({user_id:studentId});await tools.fetch_github_repos({github_username:"student"});return validModelResume();})};
 const service=createCvDraftService({store,cache,github,model,namespace:"test-v1"});
 return {service,student,model,github,cache,store,corrupt:()=>{entry={...(entry as object),resume:{summary:"invalid"}};}};
}
it("reopens an unchanged validated draft with zero additional model calls",async()=>{
 const s=setup();const first=await s.service.generate(studentId,jobId,target);
 expect(first.reused).toBe(false);
 expect(await s.service.generate(studentId,jobId,target)).toMatchObject({reused:true,resume:first.resume,generatedAt:first.generatedAt});
 expect(s.model.generate).toHaveBeenCalledTimes(1);expect(s.model.extractKeywords).toHaveBeenCalledTimes(1);
});
it("refreshes expired evidence and reuses when only the fetched timestamp changed",async()=>{
 const s=setup();await s.service.generate(studentId,jobId,target);
 s.student.cachedRepositories=s.student.cachedRepositories.map(r=>({...r,fetched_at:new Date(Date.now()-25*3600_000).toISOString()}));
 expect((await s.service.generate(studentId,jobId,target)).reused).toBe(true);
 expect(s.github.fetchGithubRepos).toHaveBeenCalledTimes(1);expect(s.model.generate).toHaveBeenCalledTimes(1);expect(s.model.extractKeywords).toHaveBeenCalledTimes(1);
});
it.each(["profile","job","evidence","force","corrupt"])("generates anew after %s changes",async(change)=>{
 const s=setup();await s.service.generate(studentId,jobId,target);
 if(change==="profile")s.student.staticProfile.skills.push("Python");
 if(change==="evidence")s.student.cachedRepositories[0].readme_content+=" Updated supported evidence.";
 if(change==="corrupt")s.corrupt();
 const input=change==="job"?{...target,job_description:target.job_description+" Build APIs."}:target;
 expect((await s.service.generate(studentId,jobId,input,{forceNew:change==="force"})).reused).toBe(false);
 expect(s.model.generate).toHaveBeenCalledTimes(2);
});
it("rejects duplicate work and keeps the previous draft after forced generation fails",async()=>{
 const s=setup();const first=await s.service.generate(studentId,jobId,target);
 let finish!:()=>void;const pending=new Promise<void>(resolve=>{finish=resolve;});
 s.model.generate.mockImplementationOnce(async()=>{await pending;throw Error("provider unavailable");});
 const forced=s.service.generate(studentId,jobId,target,{forceNew:true});
 await vi.waitFor(()=>expect(s.model.generate).toHaveBeenCalledTimes(2));
 await expect(s.service.generate(studentId,jobId,target)).rejects.toMatchObject({code:"CV_DRAFT_BUSY"});
 finish();await expect(forced).rejects.toThrow("provider unavailable");
 expect(await s.service.generate(studentId,jobId,target)).toMatchObject({reused:true,resume:first.resume});
});
it("fences a reused draft when access or its lease changes before return",async()=>{
 const s=setup();await s.service.generate(studentId,jobId,target);
 s.cache.complete.mockResolvedValueOnce(false);
 await expect(s.service.generate(studentId,jobId,target)).rejects.toMatchObject({code:"CV_DRAFT_SUPERSEDED"});
 expect(s.model.generate).toHaveBeenCalledTimes(1);
});
it("invalidates model namespaces and rejects profile changes during generation",async()=>{
 const s=setup();await s.service.generate(studentId,jobId,target);
 const changed=createCvDraftService({...s,namespace:"test-v2"});
 expect((await changed.generate(studentId,jobId,target)).reused).toBe(false);
 s.model.generate.mockImplementationOnce(async(_i,_k,tools)=>{await tools.read_user_static_profile({user_id:studentId});await tools.fetch_github_repos({github_username:"student"});s.student.staticProfile.skills.push("Python");return validModelResume();});
 await expect(changed.generate(studentId,jobId,target,{forceNew:true})).rejects.toMatchObject({code:"PROFILE_CHANGED"});
});
it("caches a source-based recovery with its disclosure and reopens it without more AI calls",async()=>{
 const s=setup();
 s.student.staticProfile.education=s.student.staticProfile.education.map(({institution,degree,graduation_year})=>({institution,degree,graduation_year}));
 s.student.staticProfile.certificates=[{name:"Introductory Course",issuer:"Example College",issued_at:"2026"}];
 const unsupported=()=>{const cv=validModelResume();cv.summary="Invented credentials from Fabricated Corp.";return cv;};
 s.model.generate.mockImplementation(async(_i,_k,tools)=>{await tools.read_user_static_profile({user_id:studentId});await tools.fetch_github_repos({github_username:"student"});return unsupported();});
 const repair=vi.fn(async()=>unsupported());
 const service=createCvDraftService({store:s.store,cache:s.cache,github:s.github,model:{...s.model,repair},namespace:"recovery-test"});
 const first=await service.generate(studentId,jobId,target);
 expect(first).toMatchObject({sourceOnly:true,reused:false});
 expect(JSON.stringify(first.resume)).not.toContain("Fabricated");
 expect(await service.generate(studentId,jobId,target)).toMatchObject({sourceOnly:true,reused:true,resume:first.resume});
 expect(s.model.generate).toHaveBeenCalledTimes(1);expect(repair).toHaveBeenCalledTimes(1);
});
