import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as schema from "../src/db/schema";
import { createCvDraftStore } from "../src/lib/agents/cv-generator/draft-store";
import { cvDraftFingerprint } from "../src/lib/agents/cv-generator/draft-key";
import { atsResumeSchema } from "../src/lib/agents/cv-generator/schemas";
import { createCvDraftService } from "../src/lib/agents/cv-generator/draft-service";
import { createResumeStore } from "../src/lib/agents/cv-generator/store";
import type { ResumeTools } from "../src/lib/agents/cv-generator/service";
import { studentId, profile, target, repositories, validModelResume } from "./fixtures/resume";

const jobId="20000000-0000-4000-8000-000000000001", otherId="10000000-0000-4000-8000-000000000002";
let pg:PGlite, store:ReturnType<typeof createCvDraftStore>, clock=new Date();
beforeAll(async()=>{pg=await PGlite.create({extensions:{vector}});const db=drizzle(pg,{schema});await migrate(db,{migrationsFolder:"drizzle"});store=createCvDraftStore(db,{now:()=>clock});});
beforeEach(async()=>{clock=new Date();await pg.exec("TRUNCATE users,companies,jobs CASCADE");await pg.query("INSERT INTO users(id,role,full_name,email,college_name) VALUES($1,'student','One','one@example.com','College'),($2,'student','Two','two@example.com','College')",[studentId,otherId]);await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES($1),($2)",[studentId,otherId]);await pg.query("INSERT INTO jobs(id,title,jd_raw_text,channel,work_policy) VALUES($1,'Engineer','A real job description','direct_off_campus','hybrid')",[jobId]);});
afterAll(async()=>{await pg?.close();});
it("keeps private drafts separated and fences concurrent, expired and stale producers",async()=>{
 const first=await store.claim(studentId,jobId);expect(first).not.toBeNull();
 expect(await store.claim(studentId,jobId)).toBeNull();
 const other=await store.claim(otherId,jobId);expect(other).not.toBeNull();
 const payload={baseKey:"a".repeat(64),evidenceKey:"b".repeat(64),keywords:["React"],resume:atsResumeSchema.parse(validModelResume()),generatedAt:clock.toISOString()};
 expect(await store.complete(studentId,jobId,first!.leaseId,payload)).toBe(true);
 const hit=await store.claim(studentId,jobId);expect(hit?.entry).toMatchObject({baseKey:payload.baseKey,resume:payload.resume});
 expect(other!.entry).toBeNull();
 clock=new Date(clock.getTime()+181_000);
 const replacement=await store.claim(studentId,jobId);expect(replacement).not.toBeNull();
 expect(await store.complete(studentId,jobId,hit!.leaseId,payload)).toBe(false);
 await store.release(studentId,jobId,hit!.leaseId);
 expect(await store.claim(studentId,jobId)).toBeNull();
 await store.release(studentId,jobId,replacement!.leaseId);
 expect((await store.claim(studentId,jobId))?.entry).toMatchObject({baseKey:payload.baseKey});
});
it("rejects disabled or non-student accounts and cascades deletion without touching resume versions",async()=>{
 const lease=await store.claim(studentId,jobId);expect(lease).not.toBeNull();
 await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1",[studentId]);
 await expect(store.claim(studentId,jobId)).rejects.toMatchObject({code:"STUDENT_NOT_FOUND"});
 expect(await store.complete(studentId,jobId,lease!.leaseId,{baseKey:"a".repeat(64),evidenceKey:"b".repeat(64),keywords:["React"],resume:atsResumeSchema.parse(validModelResume()),generatedAt:clock.toISOString()})).toBe(false);
 await pg.query("DELETE FROM jobs WHERE id=$1",[jobId]);
 expect((await pg.query<{n:number}>("SELECT count(*)::int n FROM agent_runtime.cv_drafts")).rows[0].n).toBe(0);
 expect((await pg.query<{n:number}>("SELECT count(*)::int n FROM app_runtime.application_resume_versions")).rows[0].n).toBe(0);
});
it("fingerprints semantic content and ignores only evidence timestamps and object-key order",()=>{
 const input={studentId,jobId,namespace:"model-v1",input:target,profile,username:"student"};
 expect(cvDraftFingerprint(input)).toBe(cvDraftFingerprint({...input, input:{job_description:target.job_description,target_role:target.target_role}}));
 expect(cvDraftFingerprint(repositories,true)).toBe(cvDraftFingerprint(repositories.map(r=>({...r,fetched_at:new Date().toISOString()})),true));
 expect(cvDraftFingerprint(repositories,true)).not.toBe(cvDraftFingerprint(repositories.map(r=>({...r,readme_content:"Changed"})),true));
 expect(cvDraftFingerprint(input)).not.toBe(cvDraftFingerprint({...input,studentId:otherId}));
});
it("persists reuse across service instances while isolating accounts sharing a GitHub username",async()=>{
 const db=drizzle(pg,{schema});
 const fresh=repositories.map(repo=>({...repo,fetched_at:new Date().toISOString()}));
 await pg.query("UPDATE users SET github_username='student',static_profile_json=$1,github_cached_repos_json=$2",[JSON.stringify(profile),JSON.stringify(fresh)]);
 const github={fetchGithubRepos:vi.fn(async()=>fresh)};
 const keywordModel=vi.fn(async()=>({keywords:["React","TypeScript","PostgreSQL","Docker"]}));
 const generated=vi.fn();
 const instance=(id:string)=>createCvDraftService({
   store:createResumeStore(db),cache:createCvDraftStore(db),github,namespace:"integration-v1",
   model:{extractKeywords:keywordModel,generate:async(_input,_keywords,tools:ResumeTools)=>{
     generated(id);await tools.read_user_static_profile({user_id:id});await tools.fetch_github_repos({github_username:"student"});return validModelResume();
   }},
 });
 const first=await instance(studentId).generate(studentId,jobId,target);
 expect(first.reused).toBe(false);
 expect(await instance(studentId).generate(studentId,jobId,target)).toMatchObject({reused:true,generatedAt:first.generatedAt,resume:first.resume});
 expect(generated).toHaveBeenCalledTimes(1);expect(keywordModel).toHaveBeenCalledTimes(1);
 expect((await instance(otherId).generate(otherId,jobId,target)).reused).toBe(false);
 expect(generated).toHaveBeenCalledTimes(2);
 expect((await pg.query<{n:number}>("SELECT count(*)::int n FROM agent_runtime.cv_drafts")).rows[0].n).toBe(2);
 expect((await pg.query<{n:number}>("SELECT count(*)::int n FROM applications")).rows[0].n).toBe(0);
 expect((await pg.query<{n:number}>("SELECT count(*)::int n FROM app_runtime.application_resume_versions")).rows[0].n).toBe(0);
 await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1",[studentId]);
 await expect(instance(studentId).generate(studentId,jobId,target)).rejects.toMatchObject({code:"STUDENT_NOT_FOUND"});
 expect(generated).toHaveBeenCalledTimes(2);
});
