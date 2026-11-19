import { z } from "zod";
import type { GithubFetcher } from "../../github/client";
import { CvGenerationError } from "./errors";
import { validateGroundedResume, validateKeywords } from "./grounding";
import { generationInputSchema, githubEvidenceSchema, staticProfileSchema, type GenerationInput, type AtsResume } from "./schemas";
import { createAtsResumeService, isMissingGithubAccount, optionalGithubUsername, ownsRepository, reusableRepositories, type ResumeModel, type ResumeStore } from "./service";
import { cvDraftFingerprint } from "./draft-key";
import { cvDraftEntrySchema, type CvDraftStore } from "./draft-store";

/** github: "none" when no GitHub account is saved, "not_found" when GitHub has no such user; projects are then left out. */
export type CvDraftResult={resume:AtsResume;reused:boolean;generatedAt:string;cached:boolean;sourceOnly?:boolean;github?:"none"|"not_found"};
export function createCvDraftService({store,cache,github:fetcher,model,namespace,keywordCache}:{store:ResumeStore;cache:CvDraftStore;github:GithubFetcher;model:ResumeModel;namespace:string;keywordCache?:{load(studentId:string,input:GenerationInput,extract:()=>Promise<string[]>):Promise<string[]>}}){
  return {async generate(studentId:string,jobId:string,value:unknown,{forceNew=false}:{forceNew?:boolean}={}):Promise<CvDraftResult>{
    z.uuid().parse(studentId);z.uuid().parse(jobId);const input=generationInputSchema.parse(value);
    const lease=await cache.claim(studentId,jobId);
    if(!lease)throw new CvGenerationError("CV_DRAFT_BUSY","A CV for this role is already being prepared. Wait briefly, then retry.");
    try {
      const student=await store.readStudent(studentId);
      if(!student||student.id!==studentId)throw new CvGenerationError("STUDENT_NOT_FOUND","No student profile is available for this account.");
      const parsedProfile=staticProfileSchema.safeParse(student.staticProfile);
      if(!parsedProfile.success)throw new CvGenerationError("INVALID_PROFILE","Add valid education, experience, certificates, and skills before generating a CV.");
      const profile=parsedProfile.data,username=optionalGithubUsername(student.githubUsername);
      let github:CvDraftResult["github"]=username?undefined:"none";
      const base=()=>({studentId,jobId,namespace,input,profile,username});
      const baseKey=cvDraftFingerprint(base());
      const assertCurrent=async()=>{
        const current=await store.readStudent(studentId);
        const currentProfile=staticProfileSchema.safeParse(current?.staticProfile);
        if(!current||current.id!==studentId||!currentProfile.success||cvDraftFingerprint({...base(),profile:currentProfile.data,username:optionalGithubUsername(current.githubUsername)})!==baseKey)throw new CvGenerationError("PROFILE_CHANGED","Your CV profile changed while this draft was being prepared. Retry with the current profile.");
      };
      const previous=cvDraftEntrySchema.safeParse(lease.entry);
      let keywords:string[]|undefined;
      if(previous.success&&previous.data.baseKey===baseKey)try{keywords=validateKeywords({keywords:previous.data.keywords},input);}catch{/* Invalid stored keywords are a miss. */}
      const extract=async()=>validateKeywords(await model.extractKeywords(input),input);
      const getKeywords=async()=>keywords??(keywords=keywordCache?await keywordCache.load(studentId,input,extract):await extract());
      let repos=username?reusableRepositories(student.cachedRepositories,username):[];
      if(!repos&&username){
        let fetched:unknown;
        try{fetched=await fetcher.fetchGithubRepos(username,`${input.target_role}\n${(await getKeywords()).join(" ")}`);}
        catch(error){if(!isMissingGithubAccount(error))throw error;fetched=undefined;github="not_found";}
        if(fetched===undefined)repos=[];
        else{
          repos=z.array(githubEvidenceSchema).max(12).parse(fetched);
          if(repos.some(repo=>!ownsRepository(repo,username)))throw new CvGenerationError("INVALID_GITHUB_EVIDENCE","Repository evidence did not belong to the saved account.");
          await store.cacheGithubRepositories(studentId,username,repos);
        }
      }
      repos??=[];
      const evidenceKey=cvDraftFingerprint(repos,true);
      if(!forceNew&&previous.success&&previous.data.baseKey===baseKey&&previous.data.evidenceKey===evidenceKey&&keywords){
        let validated:AtsResume|undefined;
        try{validated=validateGroundedResume({...previous.data.resume,education:previous.data.resume.education.map(row=>({...row,cgpa:row.cgpa??null})),certifications:previous.data.resume.certifications.map(row=>({...row,credential_url:row.credential_url??null}))},input,keywords,profile,repos);}catch{/* Re-ground every hit; malformed/unsupported drafts are regenerated. */}
        if(validated){
          await assertCurrent();
          if(!await cache.complete(studentId,jobId,lease.leaseId,{...previous.data,resume:validated}))throw new CvGenerationError("CV_DRAFT_SUPERSEDED","This generation was superseded or access changed. Retry to open the latest draft.");
          return {resume:validated,reused:true,generatedAt:previous.data.generatedAt,cached:true,...(previous.data.sourceOnly?{sourceOnly:true}:{}),...(github?{github}:{})};
        }
      }
      const selectedKeywords=await getKeywords();
      const evidence=repos;
      // The generator never refetches: it gets exactly this evidence (none when GitHub is missing).
      const preparedStudent={...student,githubUsername:github?null:username,cachedRepositories:evidence};
      let sourceOnly=false;
      const generator=createAtsResumeService({store:{...store,readStudent:async()=>preparedStudent},github:{fetchGithubRepos:async()=>evidence},model:{...model,extractKeywords:async()=>({keywords:selectedKeywords})},onRecovery:()=>{sourceOnly=true;}});
      const resume=await generator.generate(studentId,input);
      await assertCurrent();
      const generatedAt=new Date().toISOString();
      const saved=await cache.complete(studentId,jobId,lease.leaseId,{baseKey,evidenceKey,keywords:selectedKeywords,resume,generatedAt,...(sourceOnly?{sourceOnly:true}:{})});
      if(!saved)throw new CvGenerationError("CV_DRAFT_SUPERSEDED","This generation was superseded. Retry to open the latest draft.");
      return {resume,reused:false,generatedAt,cached:true,...(sourceOnly?{sourceOnly:true}:{}),...(github?{github}:{})};
    }finally{await cache.release(studentId,jobId,lease.leaseId).catch(()=>undefined);}
  }};
}
