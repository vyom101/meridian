import { expect,it,vi } from "vitest";
import { createDashboardCommandService,dashboardCommandSchema } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { readDashboardCommandStream } from "../src/lib/dashboard/command-stream";
import { validModelResume } from "./fixtures/resume";
import { atsResumeSchema } from "../src/lib/agents/cv-generator/schemas";

it.each([false,true])("binds draft reuse/force=%s to the authorized job without model interpretation",async forceNew=>{
 const snapshot={...demoSnapshot("student"),mode:"live" as const};const job=snapshot.jobs[0];
 const generateCvDraft=vi.fn(async()=>({resume:atsResumeSchema.parse(validModelResume()),reused:!forceNew,generatedAt:new Date().toISOString(),cached:true}));
 const parseIntent=vi.fn(async()=>{throw Error("CV requests must not need intent inference");});
 const service=createDashboardCommandService({load:async()=>snapshot,generateCvDraft,model:{parseIntent}});
 const result=await service.run({role:"student",text:"Tailor my CV for this role",jobId:job.id,forceNewCv:forceNew});
 expect(generateCvDraft).toHaveBeenCalledWith(snapshot.viewer.id,job.id,{target_role:job.title,job_description:job.description},{forceNew});
 expect(result.cvDraft).toMatchObject({reused:!forceNew});expect(parseIntent).not.toHaveBeenCalled();
 const stream=`event: result\ndata: ${JSON.stringify(result)}\n\nevent: done\ndata: {}\n\n`;
 expect((await readDashboardCommandStream(new Response(stream,{headers:{"content-type":"text/event-stream"}}))).cvDraft).toEqual(result.cvDraft);
 await expect(service.run({role:"student",text:"Tailor my CV",jobId:"20000000-0000-4000-8000-999999999999",forceNewCv:true})).rejects.toMatchObject({code:"JOB_NOT_AVAILABLE"});
 expect(generateCvDraft).toHaveBeenCalledTimes(1);
});
it("rejects force-new on unrelated commands, missing roles and other workspace roles",()=>{
 for(const value of [{role:"student",text:"Show applications",jobId:"20000000-0000-4000-8000-000000000001",forceNewCv:true},{role:"student",text:"Tailor my CV",forceNewCv:true},{role:"tpo",text:"Tailor my CV",jobId:"20000000-0000-4000-8000-000000000001",forceNewCv:true}])expect(dashboardCommandSchema.safeParse(value).success).toBe(false);
});
it("discloses when an unsupported draft was replaced with a source-based recovery",async()=>{
 const snapshot={...demoSnapshot("student"),mode:"live" as const};const job=snapshot.jobs[0];
 const generateCvDraft=vi.fn(async()=>({resume:atsResumeSchema.parse(validModelResume()),reused:false,generatedAt:new Date().toISOString(),cached:true,sourceOnly:true}));
 const result=await createDashboardCommandService({load:async()=>snapshot,generateCvDraft}).run({role:"student",text:"Tailor my CV",jobId:job.id});
 expect(result.message).toMatch(/source-based draft/i);
 expect(result.message).toMatch(/unsupported AI wording/i);
 expect(result.cvDraft?.sourceOnly).toBe(true);
 const stream=`event: result\ndata: ${JSON.stringify(result)}\n\nevent: done\ndata: {}\n\n`;
 expect((await readDashboardCommandStream(new Response(stream,{headers:{"content-type":"text/event-stream"}}))).cvDraft?.sourceOnly).toBe(true);
});
